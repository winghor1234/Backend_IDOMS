import { AUDIT_ENTITY, recordAudit } from '@/common/audit';
import { ALL_BRANCHES, type DataScope, inScope } from '@/common/access/data-scope';
import { branchService, type BranchService } from '@/modules/branches/branch.service';
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from '@/common/errors';
import { fileRefs } from '@/common/files/file-ref.repository';
import { actorNames } from '@/common/people/actor-name.repository';
import { type StaffRepository, staffRepository } from '@/common/people/staff.repository';
import { formatDocumentNo, nextDocumentNo } from '@/common/sequence/document-number';
import { isoDate, parseDate, todayUtc } from '@/common/utils/date-only';
import { paginate } from '@/common/utils/pagination';
import type { XlsxExport } from '@/common/utils/xlsx';
import { logger } from '@/config/logger';
import { AuditAction, type ComplaintStatus, type Prisma } from '@/generated/prisma/client';
import { withTransaction } from '@/infra/prisma';
import {
  type ComplaintDetailRow,
  type ComplaintRepository,
  complaintRepository,
} from '@/modules/complaints/complaint.repository';
import {
  CATEGORY_LO,
  CHANNEL_LO,
  type ComplaintStep,
  MANAGE,
  OUTCOME_LO,
  PRIORITY_LO,
  STATUS_LO,
  WORK,
  canStep,
  dueDateOf,
  statusAfter,
} from '@/modules/complaints/complaint.rules';
import type {
  AssignInput,
  ComplaintFilters,
  ComplaintInput,
  EntryInput,
  ExportComplaintsQuery,
  ListComplaintsQuery,
  ResolveInput,
} from '@/modules/complaints/complaint.schema';
import type { ComplaintDetail, ComplaintList, RelatedComplaint } from '@/modules/complaints/complaint.types';
import { toListItem } from '@/modules/complaints/complaint.view';
import { type MessageService, messageService } from '@/modules/messaging/message.service';
import { notifyUsers } from '@/modules/notifications/notification.service';

const EXPORT_LIMIT = 5000;
const yymm = (d: Date) => isoDate(d).slice(2, 7).replace('-', '');

/** Who is acting, and what their role lets them do. */
export interface Actor {
  userId: bigint;
  perms: string[];
  /** Branch data scope (`common/access/data-scope.ts`). */
  scope: DataScope;
}

/**
 * ຄຳຮ້ອງທຸກ (design `Cmp`): record a complaint, receive → review → assign → investigate →
 * resolve → close, or reject with a reason. Every step is a compare-and-swap on the status it
 * starts from and lands in the activity log, which is the complaint's history tab.
 */
export class ComplaintService {
  constructor(
    private readonly repo: ComplaintRepository = complaintRepository,
    private readonly staff: Pick<StaffRepository, 'withPermission'> = staffRepository,
    private readonly messages: Pick<MessageService, 'create'> = messageService,
    private readonly branches: Pick<BranchService, 'scopeOf'> = branchService,
  ) {}

  async list(organizationId: bigint, scope: DataScope, q: ListComplaintsQuery): Promise<ComplaintList> {
    const today = todayUtc();
    const [[rows, total], counts] = await Promise.all([
      this.repo.list(organizationId, scope, q, today, q),
      this.repo.countTabs(organizationId, scope, q, today),
    ]);
    const who = await actorNames.lookup(rows.map((r) => r.officer_id));
    return { ...paginate(rows.map((r) => toListItem(r, who, today)), total, q), counts };
  }

  async get(organizationId: bigint, id: bigint, actor: Actor): Promise<ComplaintDetail> {
    const c = await this.load(organizationId, id);
    const hidden = c.is_anonymous && !actor.perms.includes(MANAGE);
    const [files, history, previous] = await Promise.all([
      fileRefs.metaOf(organizationId, c.files.map((f) => f.file_id)),
      this.repo.history(organizationId, id),
      hidden ? [] : this.repo.sameComplainant(organizationId, actor.scope, id, c.complainant_phone, c.complainant_email),
    ]);
    const who = await actorNames.lookup([c.officer_id, c.decided_by, ...c.entries.map((e) => e.created_by), ...c.files.map((f) => f.created_by)]);
    return {
      ...toListItem(c, who, todayUtc()),
      description: c.description,
      request: c.request,
      place: c.place,
      incident_date: c.incident_date ? isoDate(c.incident_date) : null,
      complainant: {
        anonymous: c.is_anonymous,
        hidden,
        name: hidden ? null : c.complainant_name,
        phone: hidden ? null : c.complainant_phone,
        email: hidden ? null : c.complainant_email,
        previous: previous.map((p) => ({ ...p, received_date: isoDate(p.received_date) })),
      },
      resolution:
        c.outcome && c.decided_at
          ? {
              outcome: c.outcome,
              summary: c.summary,
              actions: c.actions,
              action_due: c.action_due ? isoDate(c.action_due) : null,
              decided_at: c.decided_at.toISOString(),
              decided_by: who(c.decided_by),
            }
          : null,
      closed_at: c.closed_at?.toISOString() ?? null,
      entries: c.entries.map((e) => ({
        id: e.id,
        activity: e.activity,
        date: isoDate(e.date),
        note: e.note,
        created_by: who(e.created_by),
        created_at: e.created_at.toISOString(),
      })),
      files: c.files.map((f) => {
        const meta = files(f.file_id);
        return {
          id: f.id,
          file_id: f.file_id,
          name: meta.filename,
          size: meta.size_bytes,
          mime: meta.content_type,
          created_by: who(f.created_by),
          created_at: f.created_at.toISOString(),
        };
      }),
      history: history.map((h) => ({
        id: h.id,
        action: h.action,
        summary_key: h.summary_key,
        params: (h.summary_params as Record<string, unknown> | null) ?? {},
        actor: h.actor_name,
        at: h.created_at.toISOString(),
      })),
    };
  }

  /** "ບັນທຶກຄຳຮ້ອງ": received today, due by the priority's days. */
  async create(organizationId: bigint, actor: Actor, input: ComplaintInput): Promise<ComplaintDetail> {
    await this.assertRefs(organizationId, input.project_id, input.file_ids);
    const received = todayUtc();
    const { id, code } = await withTransaction(async (tx) => {
      const no = await nextDocumentNo(tx, organizationId, 'CMP', yymm(received));
      const code = formatDocumentNo('CMP', no, yymm(received));
      const repo = this.repo.withDb(tx);
      const { id } = await repo.create({
        organization_id: organizationId,
        code,
        ...this.fields(input),
        received_date: received,
        due_date: dueDateOf(received, input.priority),
        // Scope of a complaint with no business: the recorder's branch (none = all-branch staff only).
        branch_id: actor.scope.all ? null : actor.scope.branchId,
        created_by: actor.userId,
        updated_by: actor.userId,
      });
      await this.attach(repo, organizationId, id, actor.userId, input.file_ids);
      return { id, code };
    });
    this.log(id, code, AuditAction.CREATE, 'complaint.created');
    return this.get(organizationId, id, actor);
  }

  /** "ແກ້ໄຂ" until closed; a new priority re-counts the due date from the day it was received. */
  async update(organizationId: bigint, actor: Actor, id: bigint, input: ComplaintInput): Promise<ComplaintDetail> {
    const c = await this.load(organizationId, id);
    this.assertStep('edit', c.status);
    await this.assertRefs(organizationId, input.project_id, input.file_ids);
    const known = new Set(c.files.map((f) => f.file_id.toString()));
    await withTransaction(async (tx) => {
      const repo = this.repo.withDb(tx);
      await repo.update(id, { ...this.fields(input), due_date: dueDateOf(c.received_date, input.priority), updated_by: actor.userId });
      await this.attach(repo, organizationId, id, actor.userId, input.file_ids.filter((f) => !known.has(f.toString())));
    });
    this.log(id, c.code, AuditAction.UPDATE, 'complaint.updated');
    return this.get(organizationId, id, actor);
  }

  /** "ຮັບເລື່ອງ" / "ເລີ່ມພິຈາລະນາ" / "ເລີ່ມສືບສວນ" — steps with no input. */
  async step(organizationId: bigint, actor: Actor, id: bigint, step: 'receive' | 'review' | 'start'): Promise<ComplaintDetail> {
    const c = await this.load(organizationId, id);
    if (step === 'start') this.assertWorker(c, actor);
    await this.move(c, step, { updated_by: actor.userId });
    this.log(id, c.code, AuditAction.UPDATE, `complaint.${step}`, {}, c.status, statusAfter(step, c.status));
    return this.get(organizationId, id, actor);
  }

  /** "ມອບໝາຍ" one or many; the officer gets an in-app note. */
  async assign(organizationId: bigint, actor: Actor, input: AssignInput): Promise<{ count: number }> {
    const workers = new Set((await this.staff.withPermission(organizationId, WORK)).map(String));
    if (!workers.has(String(input.officer_id))) throw new BadRequestError('The officer cannot investigate complaints');
    const rows = await this.repo.byIds(organizationId, actor.scope, input.ids);
    if (rows.length !== new Set(input.ids.map(String)).size) throw new NotFoundError('Complaint not found');
    await this.assertOfficerSees(organizationId, input.officer_id, rows);
    const bad = rows.find((r) => !canStep('assign', r.status));
    if (bad) throw new ConflictError(`${bad.code} can no longer be assigned`);
    const officer = (await actorNames.lookup([input.officer_id]))(input.officer_id);
    await withTransaction(async (tx) => {
      for (const r of rows) {
        const done = await this.repo.withDb(tx).move(r.id, r.status, { officer_id: input.officer_id, status: statusAfter('assign', r.status), updated_by: actor.userId });
        if (!done.count) throw new ConflictError(`${r.code} was changed by someone else — reload and try again`);
      }
    });
    for (const r of rows) {
      this.log(r.id, r.code, AuditAction.UPDATE, 'complaint.assigned', { officer: officer?.name ?? '', note: input.note }, r.status, statusAfter('assign', r.status));
    }
    const [only] = rows.length === 1 ? rows : [];
    notifyUsers([
      {
        organizationId,
        userId: input.officer_id,
        type: 'complaint.assigned',
        title: only ? `ມອບໝາຍຄຳຮ້ອງ ${only.code}` : `ມອບໝາຍຄຳຮ້ອງ ${rows.length} ເລື່ອງ`,
        body: input.note ?? rows.map((r) => r.title).join(' · ').slice(0, 300),
        link: only ? `/complaints/${only.id}` : '/complaints/list',
      },
    ]);
    return { count: rows.length };
  }

  /** "ບັນທຶກການສືບສວນ" while investigating. */
  async addEntry(organizationId: bigint, actor: Actor, id: bigint, input: EntryInput): Promise<ComplaintDetail> {
    const c = await this.load(organizationId, id);
    this.assertStep('entry', c.status);
    this.assertWorker(c, actor);
    if (input.date > isoDate(todayUtc())) throw new BadRequestError('The date cannot be in the future');
    await this.repo.addEntry({ complaint_id: id, activity: input.activity, date: parseDate(input.date), note: input.note, created_by: actor.userId });
    return this.get(organizationId, id, actor);
  }

  /** "ສະຫຼຸບການແກ້ໄຂ"; optionally tells the business by email. */
  async resolve(organizationId: bigint, actor: Actor, id: bigint, input: ResolveInput): Promise<ComplaintDetail> {
    const c = await this.load(organizationId, id);
    this.assertWorker(c, actor);
    await this.move(c, 'resolve', {
      outcome: input.outcome,
      summary: input.summary,
      actions: input.actions,
      action_due: input.action_due ? parseDate(input.action_due) : null,
      decided_at: new Date(),
      decided_by: actor.userId,
      updated_by: actor.userId,
    });
    this.log(id, c.code, AuditAction.UPDATE, 'complaint.resolved', { outcome: input.outcome }, c.status, 'RESOLVED');
    if (input.notify && c.project) await this.notifyBusiness(organizationId, actor.userId, c, input);
    return this.get(organizationId, id, actor);
  }

  /** "ປະຕິເສດ" with the reason the complainant is told. */
  async reject(organizationId: bigint, actor: Actor, id: bigint, reason: string): Promise<ComplaintDetail> {
    const c = await this.load(organizationId, id);
    await this.move(c, 'reject', { outcome: 'REJECTED', summary: reason, actions: null, decided_at: new Date(), decided_by: actor.userId, updated_by: actor.userId });
    this.log(id, c.code, AuditAction.UPDATE, 'complaint.rejected', { reason }, c.status, 'REJECTED');
    return this.get(organizationId, id, actor);
  }

  /** "ປິດຄຳຮ້ອງ" — no more entries afterwards. */
  async close(organizationId: bigint, actor: Actor, id: bigint, note: string | null): Promise<ComplaintDetail> {
    const c = await this.load(organizationId, id);
    await this.move(c, 'close', { closed_at: new Date(), updated_by: actor.userId });
    this.log(id, c.code, AuditAction.UPDATE, 'complaint.closed', { note }, c.status, 'CLOSED');
    return this.get(organizationId, id, actor);
  }

  /** "ປ່ຽນການເຊື່ອມໂຍງ" to another business. */
  async link(organizationId: bigint, actor: Actor, id: bigint, projectId: bigint): Promise<ComplaintDetail> {
    const c = await this.load(organizationId, id);
    this.assertStep('edit', c.status);
    const project = await this.repo.project(organizationId, projectId);
    if (!project) throw new NotFoundError('Business not found');
    await this.repo.update(id, { project_id: projectId, updated_by: actor.userId });
    this.log(id, c.code, AuditAction.UPDATE, 'complaint.linked', { business: project.name });
    return this.get(organizationId, id, actor);
  }

  async addFile(organizationId: bigint, actor: Actor, id: bigint, fileId: bigint): Promise<ComplaintDetail> {
    const c = await this.load(organizationId, id);
    this.assertStep('edit', c.status);
    await this.assertRefs(organizationId, null, [fileId]);
    await this.attach(this.repo, organizationId, id, actor.userId, [fileId]);
    return this.get(organizationId, id, actor);
  }

  /** Open complaints about a business — read by the audit detail. */
  async openOfProject(organizationId: bigint, projectId: bigint): Promise<RelatedComplaint[]> {
    return this.repo.openOfProject(organizationId, projectId);
  }

  async exportXlsx(organizationId: bigint, scope: DataScope, q: ExportComplaintsQuery): Promise<XlsxExport> {
    const today = todayUtc();
    const rows = q.ids
      ? await this.repo.byIds(organizationId, scope, q.ids)
      : (await this.repo.list(organizationId, scope, q as ComplaintFilters, today, { limit: EXPORT_LIMIT, offset: 0 }))[0];
    const who = await actorNames.lookup(rows.map((r) => r.officer_id));
    return {
      filename: `complaints-${isoDate(today)}.xlsx`,
      sheets: [
        {
          name: 'ຄຳຮ້ອງທຸກ',
          headers: ['ເລກອ້າງອີງ', 'ເລື່ອງ', 'ປະເພດ', 'ຄວາມສຳຄັນ', 'ຊ່ອງທາງ', 'ສະຖານະ', 'ໜ່ວຍທຸລະກິດ', 'ແຂວງ', 'ເຈົ້າໜ້າທີ່', 'ວັນທີຮັບ', 'ກຳນົດແກ້ໄຂ'],
          rows: rows.map((r) => toListItem(r, who, today)).map((x) => [
            x.code,
            x.title,
            CATEGORY_LO[x.category],
            PRIORITY_LO[x.priority],
            CHANNEL_LO[x.channel],
            STATUS_LO[x.status],
            x.business?.name ?? '',
            x.business?.province ?? '',
            x.officer?.name ?? '',
            x.received_date,
            x.due_date,
          ]),
        },
      ],
    };
  }

  // ─── helpers ───────────────────────────────────────────────────────────────

  private fields(input: ComplaintInput) {
    return {
      is_anonymous: input.is_anonymous,
      complainant_name: input.complainant_name,
      complainant_phone: input.complainant_phone,
      complainant_email: input.complainant_email,
      channel: input.channel,
      title: input.title,
      category: input.category,
      priority: input.priority,
      incident_date: input.incident_date ? parseDate(input.incident_date) : null,
      description: input.description,
      request: input.request,
      place: input.place,
      project_id: input.project_id,
    };
  }

  /** The investigator must be able to see every complaint handed over (same branch, or all branches). */
  private async assertOfficerSees(organizationId: bigint, officerId: bigint, rows: Array<{ project: { company: { branch_id: bigint | null } } | null; branch_id: bigint | null }>) {
    const scope = await this.branches.scopeOf(organizationId, officerId);
    if (rows.some((r) => !inScope(scope, r.project ? r.project.company.branch_id : r.branch_id))) {
      throw new BadRequestError('The officer works in another branch');
    }
  }

  private async assertRefs(organizationId: bigint, projectId: bigint | null, fileIds: bigint[]) {
    if (projectId && !(await this.repo.project(organizationId, projectId))) throw new NotFoundError('Business not found');
    if (fileIds.length && !(await fileRefs.allExist(organizationId, fileIds))) throw new BadRequestError('A file was not found');
  }

  private async attach(repo: ComplaintRepository, organizationId: bigint, id: bigint, userId: bigint, fileIds: bigint[]) {
    if (!fileIds.length) return;
    await repo.addFiles(fileIds.map((file_id) => ({ organization_id: organizationId, complaint_id: id, file_id, created_by: userId })));
  }

  private assertStep(step: ComplaintStep, status: ComplaintStatus) {
    if (!canStep(step, status)) throw new ConflictError(`Not allowed while the complaint is ${STATUS_LO[status]}`);
  }

  /** The investigation belongs to the assigned officer (or a complaint manager). */
  private assertWorker(c: ComplaintDetailRow, actor: Actor) {
    if (c.officer_id !== actor.userId && !actor.perms.includes(MANAGE)) throw new ForbiddenError('Only the assigned officer can work on this complaint');
  }

  private async move(c: ComplaintDetailRow, step: ComplaintStep, data: Prisma.ComplaintUncheckedUpdateManyInput) {
    this.assertStep(step, c.status);
    const done = await this.repo.move(c.id, c.status, { ...data, status: statusAfter(step, c.status) });
    if (!done.count) throw new ConflictError('The complaint was changed by someone else — reload and try again');
  }

  private log(id: bigint, code: string, action: AuditAction, summaryKey: string, params: Record<string, unknown> = {}, from?: ComplaintStatus, to?: ComplaintStatus) {
    recordAudit({
      action,
      entityType: AUDIT_ENTITY.COMPLAINT,
      entityId: id,
      entityLabel: code,
      summaryKey,
      summaryParams: params,
      ...(from && to && from !== to ? { changes: [{ field: 'status', from, to }] } : {}),
    });
  }

  /** A failed email never undoes the resolution. */
  private async notifyBusiness(organizationId: bigint, userId: bigint, c: ComplaintDetailRow, input: ResolveInput) {
    if (!c.project) return;
    try {
      await this.messages.create(organizationId, userId, ALL_BRANCHES, {
        category: 'ASSESSMENT',
        channels: ['EMAIL'],
        template_id: null,
        subject: `ຜົນການພິຈາລະນາຄຳຮ້ອງ ${c.code}`,
        body: [
          `ຄຳຮ້ອງ ${c.code} "${c.title}" ກ່ຽວກັບ ${c.project.name}: ${OUTCOME_LO[input.outcome]}.`,
          `ສິ່ງທີ່ຕ້ອງດຳເນີນການ: ${input.actions}`,
          ...(input.action_due ? [`ກຳນົດໃຫ້ແລ້ວ: ${input.action_due.split('-').reverse().join('/')}`] : []),
        ].join('\n'),
        send_at: null,
        audience: 'PICK',
        company_ids: [c.project.company.id],
      });
      this.log(c.id, c.code, AuditAction.UPDATE, 'complaint.notified');
    } catch (err) {
      logger.warn({ err, complaint: c.code }, 'complaint: the result notice was not queued');
    }
  }

  private async load(organizationId: bigint, id: bigint): Promise<ComplaintDetailRow> {
    const c = await this.repo.find(organizationId, id);
    if (!c) throw new NotFoundError('Complaint not found');
    return c;
  }
}

export const complaintService = new ComplaintService();
