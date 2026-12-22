import { AUDIT_ENTITY, recordAudit } from '@/common/audit';
import { ALL_BRANCHES, type DataScope } from '@/common/access/data-scope';
import { BadRequestError, ConflictError, NotFoundError } from '@/common/errors';
import { fileRefs } from '@/common/files/file-ref.repository';
import { actorNames } from '@/common/people/actor-name.repository';
import { type StaffRepository, staffRepository } from '@/common/people/staff.repository';
import { formatDocumentNo, nextDocumentNo } from '@/common/sequence/document-number';
import { isoDate, parseDate, todayUtc } from '@/common/utils/date-only';
import { paginate } from '@/common/utils/pagination';
import type { XlsxExport } from '@/common/utils/xlsx';
import { logger } from '@/config/logger';
import { AuditAction, type AuditCategory, type Prisma } from '@/generated/prisma/client';
import { withTransaction } from '@/infra/prisma';
import { type AuditDetailRow, type AuditRepository, auditRepository } from '@/modules/audits/audit.repository';
import {
  AUDIT_TABS,
  AUDIT_TYPE_LO,
  FINDING_DAYS,
  VERDICT_LO,
  appliesTo,
  findingCode,
  needsFinding,
  scoreOf,
  severityOf,
  submitProblem,
} from '@/modules/audits/audit.rules';
import type { AuditFilters, AuditInput, EvidenceInput, ListAuditsQuery, MarksInput } from '@/modules/audits/audit.schema';
import type { AuditDetail, AuditList } from '@/modules/audits/audit.types';
import { toFinding, toListItem } from '@/modules/audits/audit.view';
import { type CriterionRepository, criterionRepository } from '@/modules/audits/criterion.repository';
import { complaintService } from '@/modules/complaints/complaint.service';
import { type MessageService, messageService } from '@/modules/messaging/message.service';

const EXPORT_LIMIT = 5000;
export const AUDITOR_CODE = 'audits.manage';
const REGISTERED = ['ACTIVE', 'SUSPENDED'];
const DAY_MS = 86_400_000;
const dmy = (iso: string) => iso.split('-').reverse().join('/');

type Tx = Prisma.TransactionClient;

/**
 * ກວດສອບ ແລະການປະຕິບັດຕາມ (design `Aud`): open an audit on a registered business, mark every
 * criterion, send the result (score + verdict + findings), reopen with a reason, attach evidence
 * and close findings. Criteria are copied into the audit when it opens, so library edits never
 * change an old result.
 */
export class AuditService {
  constructor(
    private readonly repo: AuditRepository = auditRepository,
    private readonly criteria: CriterionRepository = criterionRepository,
    private readonly staff: Pick<StaffRepository, 'withPermission'> = staffRepository,
    private readonly messages: Pick<MessageService, 'create'> = messageService,
  ) {}

  async list(organizationId: bigint, scope: DataScope, q: ListAuditsQuery): Promise<AuditList> {
    const [[rows, total], groups] = await Promise.all([
      this.repo.list(organizationId, scope, q, q),
      this.repo.countByTab(organizationId, scope, q),
    ]);
    const who = await actorNames.lookup(rows.map((r) => r.lead_id));
    const counts = { all: 0, ...Object.fromEntries(AUDIT_TABS.map((t) => [t, 0])) } as AuditList['counts'];
    for (const g of groups) {
      counts[g.status === 'SUBMITTED' && g.verdict ? g.verdict : 'WAIT'] += g._count._all;
      counts.all += g._count._all;
    }
    return { ...paginate(rows.map((r) => toListItem(r, who)), total, q), counts };
  }

  async get(organizationId: bigint, id: bigint): Promise<AuditDetail> {
    const a = await this.load(organizationId, id);
    const [previous, history, thresholds, files, complaints] = await Promise.all([
      this.repo.previous(a.project_id, a.year),
      this.repo.history(organizationId, id),
      this.criteria.thresholds(organizationId),
      fileRefs.metaOf(organizationId, a.evidence.map((e) => e.file_id)),
      complaintService.openOfProject(organizationId, a.project_id),
    ]);
    const who = await actorNames.lookup([
      a.lead_id,
      a.submitted_by,
      ...a.members.map((m) => m.user_id),
      ...a.evidence.map((e) => e.created_by),
      ...a.findings.map((f) => f.resolved_by),
    ]);
    const codeOf = new Map(a.items.map((i) => [i.id.toString(), i.code]));
    return {
      ...toListItem(a, who),
      note: a.note,
      notify_business: a.notify_business,
      categories: a.categories,
      members: a.members.map((m) => who(m.user_id)).filter((m) => m !== null),
      items: a.items.map(({ audit_id: _a, updated_by: _u, updated_at: _t, ...i }) => i),
      findings: a.findings.map((f) => toFinding(f, who)),
      evidence: a.evidence.map((e) => {
        const meta = files(e.file_id);
        return {
          id: e.id,
          file_id: e.file_id,
          item_id: e.item_id,
          item_code: e.item_id ? (codeOf.get(e.item_id.toString()) ?? null) : null,
          name: meta.filename,
          size: meta.size_bytes,
          mime: meta.content_type,
          created_by: who(e.created_by),
          created_at: e.created_at.toISOString(),
        };
      }),
      previous: previous && {
        year: previous.year,
        score: previous.score,
        verdict: previous.verdict,
        marks: Object.fromEntries(previous.items.map((i) => [i.criterion_id.toString(), i.result])),
      },
      history: history.map((h) => ({
        id: h.id,
        action: h.action,
        summary_key: h.summary_key,
        params: (h.summary_params as Record<string, unknown> | null) ?? {},
        actor: h.actor_name,
        at: h.created_at.toISOString(),
      })),
      thresholds,
      submitted_at: a.submitted_at?.toISOString() ?? null,
      submitted_by: who(a.submitted_by),
      complaints,
    };
  }

  /** "ເປີດການກວດສອບ": copies the active criteria of the chosen groups that fit the business. */
  async create(organizationId: bigint, userId: bigint, input: AuditInput): Promise<AuditDetail> {
    if (input.visit_date < isoDate(todayUtc())) throw new BadRequestError('The visit date cannot be in the past');
    const project = await this.assertInput(organizationId, input);
    const criteria = (await this.criteria.activeIn(organizationId, input.categories)).filter((c) => appliesTo(c.sectors, project.sector));
    if (!criteria.length) throw new BadRequestError('No active criteria in the chosen groups');
    const { id, code } = await withTransaction(async (tx) => {
      const no = await nextDocumentNo(tx, organizationId, 'AUD', String(input.year));
      const code = formatDocumentNo('AUD', no, String(input.year));
      const repo = this.repo.withDb(tx);
      const { id } = await repo.create({ organization_id: organizationId, code, ...this.fields(input), created_by: userId, updated_by: userId });
      await repo.setMembers(id, this.memberIds(input));
      await repo.addItems(criteria.map((c) => this.itemOf(id, c)));
      return { id, code };
    });
    recordAudit({ action: AuditAction.CREATE, entityType: AUDIT_ENTITY.AUDIT, entityId: id, entityLabel: `${code} ${project.name}`, summaryKey: 'audit.created' });
    if (input.notify_business) await this.notify(organizationId, userId, id, code, project.company.id, project.name, input.visit_date);
    return this.get(organizationId, id);
  }

  /** "ແກ້ໄຂ": the groups can change only while the audit is open (items follow them). */
  async update(organizationId: bigint, userId: bigint, id: bigint, input: AuditInput): Promise<AuditDetail> {
    const a = await this.load(organizationId, id);
    if (input.project_id !== a.project_id) throw new BadRequestError('The business of an audit cannot change');
    const groupsChanged = !sameSet(input.categories, a.categories);
    if (groupsChanged && a.status !== 'OPEN') throw new ConflictError('Reopen the audit before changing its criteria groups');
    const project = await this.assertInput(organizationId, input);
    const added = groupsChanged ? await this.addedCriteria(organizationId, a, input.categories, project.sector) : [];
    const removed = a.items.filter((i) => !input.categories.includes(i.category)).map((i) => i.criterion_id);
    if (groupsChanged && a.items.length - removed.length + added.length === 0) throw new BadRequestError('No active criteria in the chosen groups');
    await withTransaction(async (tx) => {
      const repo = this.repo.withDb(tx);
      await repo.update(id, { ...this.fields(input), updated_by: userId });
      await repo.setMembers(id, this.memberIds(input));
      if (removed.length) await repo.removeItems(id, removed);
      if (added.length) await repo.addItems(added.map((c) => this.itemOf(id, c)));
    });
    recordAudit({ action: AuditAction.UPDATE, entityType: AUDIT_ENTITY.AUDIT, entityId: id, entityLabel: a.code, summaryKey: 'audit.updated' });
    return this.get(organizationId, id);
  }

  /** "ບັນທຶກຮ່າງ" of an assessment. */
  async saveMarks(organizationId: bigint, userId: bigint, id: bigint, input: MarksInput): Promise<AuditDetail> {
    const a = await this.loadOpen(organizationId, id);
    await withTransaction((tx) => this.writeMarks(tx, a, userId, input));
    return this.get(organizationId, id);
  }

  /** "ສົ່ງຜົນປະເມີນ": every criterion marked, a note on each partial / failed one. */
  async submit(organizationId: bigint, userId: bigint, id: bigint, input: MarksInput): Promise<AuditDetail> {
    const a = await this.loadOpen(organizationId, id);
    const project = await this.repo.project(organizationId, a.project_id);
    const thresholds = await this.criteria.thresholds(organizationId);
    const result = await withTransaction(async (tx) => {
      await this.writeMarks(tx, a, userId, input);
      const fresh = await this.repo.withDb(tx).find(organizationId, id);
      if (!fresh) throw new NotFoundError('Audit not found');
      const problem = submitProblem(fresh.items);
      if (problem) throw new BadRequestError(problem);
      const { score, verdict } = scoreOf(fresh.items, thresholds);
      const done = await this.repo.withDb(tx).submit(id, { score, verdict, submitted_by: userId });
      if (!done.count) throw new ConflictError('The audit was already sent');
      await this.openFindings(tx, fresh, project?.company.contacts[0]?.full_name ?? null);
      return { score, verdict };
    });
    recordAudit({
      action: AuditAction.UPDATE,
      entityType: AUDIT_ENTITY.AUDIT,
      entityId: id,
      entityLabel: a.code,
      summaryKey: 'audit.submitted',
      summaryParams: result,
      changes: [{ field: 'status', from: 'OPEN', to: 'SUBMITTED' }],
    });
    return this.get(organizationId, id);
  }

  /** "ປະເມີນຄືນ" of a sent audit — the reason is kept in the history. */
  async reopen(organizationId: bigint, userId: bigint, id: bigint, reason: string): Promise<AuditDetail> {
    const a = await this.load(organizationId, id);
    if (a.status !== 'SUBMITTED') throw new ConflictError('Only a sent audit can be reopened');
    await this.repo.update(id, { status: 'OPEN', score: null, verdict: null, submitted_at: null, submitted_by: null, updated_by: userId });
    recordAudit({
      action: AuditAction.UPDATE,
      entityType: AUDIT_ENTITY.AUDIT,
      entityId: id,
      entityLabel: a.code,
      summaryKey: 'audit.reopened',
      summaryParams: { reason, score: a.score },
      changes: [{ field: 'status', from: 'SUBMITTED', to: 'OPEN' }],
    });
    return this.get(organizationId, id);
  }

  async addEvidence(organizationId: bigint, userId: bigint, id: bigint, input: EvidenceInput): Promise<AuditDetail> {
    const a = await this.load(organizationId, id);
    if (input.item_id && !a.items.some((i) => i.id === input.item_id)) throw new BadRequestError('The criterion is not part of this audit');
    if (!(await fileRefs.allExist(organizationId, [input.file_id]))) throw new BadRequestError('The file was not found');
    await this.repo.addEvidence({ organization_id: organizationId, audit_id: id, item_id: input.item_id, file_id: input.file_id, created_by: userId });
    return this.get(organizationId, id);
  }

  /** "ຢືນຢັນວ່າແກ້ໄຂແລ້ວ" */
  async resolveFinding(organizationId: bigint, userId: bigint, id: bigint, findingId: bigint): Promise<AuditDetail> {
    const a = await this.load(organizationId, id);
    const f = a.findings.find((x) => x.id === findingId);
    if (!f) throw new NotFoundError('Finding not found');
    const done = await this.repo.resolveFinding(id, findingId, userId);
    if (!done.count) throw new ConflictError('The finding is already resolved');
    recordAudit({
      action: AuditAction.UPDATE,
      entityType: AUDIT_ENTITY.AUDIT,
      entityId: id,
      entityLabel: a.code,
      summaryKey: 'audit.finding_resolved',
      summaryParams: { code: f.code },
    });
    return this.get(organizationId, id);
  }

  async exportXlsx(organizationId: bigint, scope: DataScope, f: AuditFilters): Promise<XlsxExport> {
    const [rows] = await this.repo.list(organizationId, scope, f, { limit: EXPORT_LIMIT, offset: 0 });
    const who = await actorNames.lookup(rows.map((r) => r.lead_id));
    return {
      filename: `audits-${isoDate(new Date())}.xlsx`,
      sheets: [
        {
          name: 'ການກວດສອບ',
          headers: ['ເລກທີ', 'ໜ່ວຍທຸລະກິດ', 'ບໍລິສັດ', 'ແຂວງ', 'ປະເພດ', 'ຜູ້ກວດຫຼັກ', 'ວັນລົງກວດ', 'ຄະແນນ (%)', 'ຜົນ'],
          rows: rows.map((r) => toListItem(r, who)).map((x) => [
            x.code,
            x.business.name,
            x.business.company,
            x.business.province ?? '',
            AUDIT_TYPE_LO[x.type],
            x.lead?.name ?? '',
            x.visit_date,
            x.score ?? '',
            VERDICT_LO[x.tab],
          ]),
        },
      ],
    };
  }

  // ─── helpers ───────────────────────────────────────────────────────────────

  private fields(input: AuditInput) {
    return {
      project_id: input.project_id,
      type: input.type,
      year: input.year,
      visit_date: parseDate(input.visit_date),
      due_date: input.due_date ? parseDate(input.due_date) : null,
      lead_id: input.lead_id,
      note: input.note,
      notify_business: input.notify_business,
      categories: input.categories,
    };
  }

  private memberIds(input: AuditInput): bigint[] {
    return [...new Map(input.member_ids.filter((m) => m !== input.lead_id).map((m) => [m.toString(), m])).values()];
  }

  private itemOf(auditId: bigint, c: Awaited<ReturnType<CriterionRepository['activeIn']>>[number]): Prisma.AuditItemCreateManyInput {
    return {
      audit_id: auditId,
      criterion_id: c.id,
      code: c.code,
      category: c.category,
      name: c.name,
      weight: c.weight,
      is_mandatory: c.is_mandatory,
      pass_if: c.pass_if,
      partial_if: c.partial_if,
      evidence_hint: c.evidence_hint,
    };
  }

  /** The business is registered, the due date follows the visit, and the team are auditors who can see its branch. */
  private async assertInput(organizationId: bigint, input: AuditInput) {
    const project = await this.repo.project(organizationId, input.project_id);
    if (!project) throw new NotFoundError('Business not found');
    if (!REGISTERED.includes(project.status)) throw new ConflictError('Only a registered business can be audited');
    if (input.due_date && input.due_date < input.visit_date) throw new BadRequestError('The result date must be on or after the visit date');
    const seeing = { branchId: project.company.branch_id };
    const auditors = new Set((await this.staff.withPermission(organizationId, AUDITOR_CODE, seeing)).map(String));
    if (!auditors.has(String(input.lead_id))) throw new BadRequestError('The lead auditor must be an auditor');
    if (input.member_ids.some((m) => !auditors.has(String(m)))) throw new BadRequestError('Every team member must be an auditor');
    return project;
  }

  private async addedCriteria(organizationId: bigint, a: AuditDetailRow, categories: AuditCategory[], sector: AuditDetailRow['project']['sector']) {
    const have = new Set(a.items.map((i) => i.criterion_id.toString()));
    const fresh = categories.filter((c) => !a.categories.includes(c));
    if (!fresh.length) return [];
    const rows = await this.criteria.activeIn(organizationId, fresh);
    return rows.filter((c) => appliesTo(c.sectors, sector) && !have.has(c.id.toString()));
  }

  private async writeMarks(tx: Tx, a: AuditDetailRow, userId: bigint, input: MarksInput): Promise<void> {
    const known = new Set(a.items.map((i) => i.id.toString()));
    const bad = input.items.find((i) => !known.has(i.item_id.toString()));
    if (bad) throw new BadRequestError('A criterion is not part of this audit');
    const repo = this.repo.withDb(tx);
    for (const m of input.items) await repo.saveMark(a.id, m.item_id, { result: m.result, note: m.note, updated_by: userId });
  }

  /** One finding per partial / failed criterion; a re-sent audit keeps the existing ones. */
  private async openFindings(tx: Tx, a: AuditDetailRow, owner: string | null): Promise<void> {
    const repo = this.repo.withDb(tx);
    const failing = a.items.filter((i) => needsFinding(i.result));
    const due = a.due_date ?? new Date(todayUtc().getTime() + FINDING_DAYS * DAY_MS);
    for (const i of failing) {
      const mark = i.result as 'PARTIAL' | 'FAIL';
      const facts = { severity: severityOf(mark), title: i.note?.trim() || i.name, action: i.pass_if };
      await repo.upsertFinding(
        i.id,
        { organization_id: a.organization_id, audit_id: a.id, item_id: i.id, code: findingCode(a.code, i.code), due_date: due, owner, ...facts },
        { ...facts, status: 'OPEN', resolved_at: null, resolved_by: null },
      );
    }
    await repo.dropOpenFindings(a.id, failing.map((i) => i.id));
  }

  /** "ສົ່ງ Email ແຈ້ງທຸລະກິດ": a failed send never undoes the audit. */
  private async notify(organizationId: bigint, userId: bigint, id: bigint, code: string, companyId: bigint, name: string, visit: string) {
    try {
      await this.messages.create(organizationId, userId, ALL_BRANCHES, {
        category: 'ASSESSMENT',
        channels: ['EMAIL'],
        template_id: null,
        subject: `ແຈ້ງກຳນົດລົງກວດສອບ ${name}`,
        body: `ເຈົ້າໜ້າທີ່ຈະລົງກວດສອບການປະຕິບັດຕາມຂອງ ${name} ໃນວັນທີ ${dmy(visit)} (ເລກທີ ${code}). ກະລຸນາກຽມເອກະສານທີ່ກ່ຽວຂ້ອງ.`,
        send_at: null,
        audience: 'PICK',
        company_ids: [companyId],
      });
      recordAudit({ action: AuditAction.UPDATE, entityType: AUDIT_ENTITY.AUDIT, entityId: id, entityLabel: code, summaryKey: 'audit.notified' });
    } catch (err) {
      logger.warn({ err, audit: code }, 'audit: the visit notice was not queued');
    }
  }

  private async load(organizationId: bigint, id: bigint): Promise<AuditDetailRow> {
    const a = await this.repo.find(organizationId, id);
    if (!a) throw new NotFoundError('Audit not found');
    return a;
  }

  private async loadOpen(organizationId: bigint, id: bigint): Promise<AuditDetailRow> {
    const a = await this.load(organizationId, id);
    if (a.status !== 'OPEN') throw new ConflictError('The audit was already sent — reopen it first');
    return a;
  }
}

const sameSet = <T>(a: T[], b: T[]) => a.length === b.length && a.every((x) => b.includes(x));

export const auditService = new AuditService();
