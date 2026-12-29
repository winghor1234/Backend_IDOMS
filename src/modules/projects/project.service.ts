import type { Frequency, ProjectStatus } from '@/generated/prisma/client';
import { SECTOR_LO } from '@/common/locale/lao-labels';
import { fileRefs } from '@/common/files/file-ref.repository';
import {
  type CycleRule,
  cycleModeOf,
  cycleOn,
  licenceExpiryOf,
  nextCycle,
  startsBeforeStop,
  stopDateOf,
  watermarkBefore,
} from '@/modules/obligations/obligation.rules';
import { AuditAction } from '@/generated/prisma/client';
import { AUDIT_ENTITY, recordAudit } from '@/common/audit';
import { BadRequestError, ConflictError, IncompleteSectionsError, NotFoundError } from '@/common/errors';
import { formatDocumentNo, nextDocumentNo } from '@/common/sequence/document-number';
import { isoDate, parseDate, todayUtc } from '@/common/utils/date-only';
import { paginate, type Paginated } from '@/common/utils/pagination';
import type { XlsxExport } from '@/common/utils/xlsx';
import { withTransaction } from '@/infra/prisma';
import { companyService, type CompanyService } from '@/modules/companies/company.service';
import { geoService, type GeoService, placeOf, withoutPlace } from '@/modules/geo/geo.service';
import { type ApprovalService, approvalService, type Decision, type DecisionOutcome } from '@/modules/approvals/approval.service';
import { obligationService, type ObligationService } from '@/modules/obligations/obligation.service';
import { auditReportService } from '@/modules/audits/audit-report.service';
import { complaintService } from '@/modules/complaints/complaint.service';
import { branchService, type BranchService } from '@/modules/branches/branch.service';
import {
  type ProjectDetailRow,
  type ProjectListRow,
  type ProjectRepository,
  projectRepository,
} from '@/modules/projects/project.repository';
import {
  alignPayMethod,
  canReactivate,
  canSuspend,
  complianceIds,
  DELETABLE,
  isEditable,
  missingRequired,
  type ScheduleSettings,
  sectionsOf,
  SUBMITTABLE,
} from '@/modules/projects/project.rules';
import type {
  AddDocumentInput,
  CreateProjectInput,
  ExportProjectsQuery,
  ListProjectsQuery,
  PutLicensesInput,
  ScheduleInput,
  UpdateProjectInput,
} from '@/modules/projects/project.schema';
import type {
  ProjectDetailView,
  ProjectHistoryItem,
  ProjectListItem,
  ProjectScheduleView,
  ProjectSummary,
} from '@/modules/projects/project.types';

// 24 \times 60 \times 60 \times 1000 = 86,400,000
const DAY_MS = 86_400_000;
/** "ໃບອະນຸຍາດໃກ້ໝົດ": the business license ends within this many days (design `Biz`). */
export const EXPIRING_DAYS = 90;
const EXPORT_LIMIT = 5000;
/** `approval_request.entity_type` of a registration. */
const ENTITY = 'project';

type Actor = { id: bigint; permissions: readonly string[] };

/** Where a registration goes after a decision (ADVANCED keeps it waiting). */
const REGISTER_OUTCOME: Partial<Record<DecisionOutcome, ProjectStatus>> = {
  APPROVED: 'ACTIVE',
  RETURNED: 'RETURNED',
  REJECTED: 'CLOSED',
};

const STATUS_LO: Record<string, string> = {
  DRAFT: 'ຮ່າງ',
  PENDING_REVIEW: 'ລໍຖ້າອະນຸມັດ',
  RETURNED: 'ສົ່ງກັບແກ້ໄຂ',
  ACTIVE: 'ໃຊ້ງານ',
  SUSPENDED: 'ປິດໃຊ້ງານ',
  CLOSED: 'ປິດແລ້ວ',
};

const isoDateOrNull = (d: Date | null): string | null => (d ? isoDate(d) : null);
/** `undefined` = leave as is, `null` = clear, a string = set. */
const parseOptionalDate = (s: string | null | undefined): Date | null | undefined =>
  s === undefined ? undefined : s === null ? null : parseDate(s);

type Verdicts = Map<string, { verdict: string | null; score: number | null }>;
const NOT_ASSESSED = { verdict: null, score: null };
const thisYear = () => new Date().getUTCFullYear();

function toListItem(p: ProjectListRow, owed: Map<string, bigint>, verdicts: Verdicts): ProjectListItem {
  return {
    id: p.id,
    code: p.code,
    name: p.name,
    sector: p.sector,
    status: p.status,
    province: p.province,
    district: p.district,
    latitude: p.latitude?.toString() ?? null,
    longitude: p.longitude?.toString() ?? null,
    capacity_value: p.capacity_value?.toString() ?? null,
    capacity_unit: p.capacity_unit,
    company: p.company,
    license_expiry_date: isoDateOrNull(p.licenses[0]?.expiry_date ?? null),
    owed: (owed.get(p.id.toString()) ?? 0n).toString(),
    compliance: verdicts.get(p.id.toString()) ?? NOT_ASSESSED,
    updated_at: p.updated_at.toISOString(),
  };
}

type HistoryRow = Awaited<ReturnType<ProjectRepository['history']>>[number];

const fieldsOf = (changes: unknown): string[] =>
  Array.isArray(changes) ? changes.map((c) => String((c as { field?: unknown }).field ?? '')).filter(Boolean) : [];

function toHistoryItem(r: HistoryRow): ProjectHistoryItem {
  const params = (r.summary_params ?? {}) as { reason?: unknown };
  return {
    id: r.id,
    entity: r.entity_type === 'company' ? 'company' : 'project',
    action: r.action,
    summary_key: r.summary_key,
    fields: fieldsOf(r.changes),
    reason: typeof params.reason === 'string' ? params.reason : null,
    actor_name: r.actor_name,
    at: r.created_at.toISOString(),
  };
}

const settingsOf = (raw: unknown): ScheduleSettings =>
  raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as ScheduleSettings) : {};

type ScheduleRow = ProjectDetailRow['schedules'][number];

/** How the schedule counts cycles once started (the due day does not move cycle starts). */
const ruleOfRow = (s: ScheduleRow, frequency: Frequency = s.frequency): CycleRule => ({
  frequency,
  anchor: cycleModeOf(s.calc_params) && s.last_generated_to ? s.start_date : null,
  dueDay: 1,
});

/** Where automatic cycles stop, and why: the business licence expiry or the project end, whichever is first. */
function stopOf(s: ScheduleRow, project: Pick<ProjectDetailRow, 'end_date' | 'licenses'>): ProjectScheduleView['stop'] {
  const licence = licenceExpiryOf(project.licenses);
  const date = stopDateOf(s.end_date, project.end_date, licence);
  if (!date) return null;
  return { date: isoDate(date), reason: licence && licence.getTime() === date.getTime() ? 'LICENSE' : 'PROJECT_END' };
}

function toScheduleView(s: ScheduleRow | undefined, project: Pick<ProjectDetailRow, 'end_date' | 'licenses'>): ProjectScheduleView | null {
  if (!s) return null;
  const p = settingsOf(s.calc_params);
  const next = s.last_generated_to ? nextCycle(ruleOfRow(s), s.last_generated_to).start : null;
  const stop = stopOf(s, project);
  const mode = cycleModeOf(s.calc_params);
  return {
    id: s.id,
    frequency: s.frequency,
    calc_method: s.calc_method,
    amount: s.amount.toString(),
    pay_channel: p.pay_channel ?? null,
    notify_days: p.notify_days ?? null,
    notify_channels: p.notify_channels ?? [],
    plan_months: p.plan_months ?? null,
    pay_method: p.pay_method ?? null,
    bank: p.bank ?? null,
    auto_generate: s.is_active,
    next_cycle_start: next ? isoDate(next) : null,
    cycle_start: mode && s.last_generated_to ? { mode, date: isoDate(s.start_date) } : null,
    stop,
    stopped: !!next && !!stop && !startsBeforeStop(next, parseDate(stop.date)),
  };
}

/**
 * Resuming paused cycles continues from the CURRENT cycle: the cycles that passed while paused
 * are skipped, not billed in one burst.
 */
function resumeFrom(current: ScheduleRow | undefined, autoGenerate: boolean | undefined, frequency: Frequency) {
  if (!autoGenerate || !current || current.is_active || !current.last_generated_to) return {};
  const rule = ruleOfRow(current, frequency);
  const skipTo = watermarkBefore(rule, cycleOn(rule, todayUtc()));
  return skipTo > current.last_generated_to ? { last_generated_to: skipTo } : {};
}

/** Converts the date strings of a section 1/2 patch into Date columns. */
function projectData(input: Omit<UpdateProjectInput, 'province_id' | 'district_id' | 'village_id' | 'village'>) {
  const { start_date, end_date, ...rest } = input;
  return {
    ...rest,
    ...(start_date !== undefined ? { start_date: parseOptionalDate(start_date) } : {}),
    ...(end_date !== undefined ? { end_date: parseOptionalDate(end_date) } : {}),
  };
}

/**
 * Project registration (ຂັ້ນຕອນທີ 1): search → link or create company → fill sections →
 * save (submit) → ACTIVE. Obligations attach to ACTIVE projects.
 */
export class ProjectService {
  constructor(
    private readonly repo: ProjectRepository = projectRepository,
    private readonly companies: CompanyService = companyService,
    private readonly geo: GeoService = geoService,
    private readonly obligations: ObligationService = obligationService,
    private readonly approvals: ApprovalService = approvalService,
    private readonly branches: BranchService = branchService,
  ) {}

  private async rows(organizationId: bigint, userId: bigint, query: ExportProjectsQuery, limit: number, offset: number) {
    const [verdicts, scope] = await Promise.all([
      auditReportService.verdicts(organizationId, thisYear()),
      this.branches.scopeOf(organizationId, userId),
    ]);
    const [rows, total] = await this.repo.list(organizationId, {
      ...query,
      scope,
      ...(query.compliance ? complianceIds(verdicts, query.compliance) : {}),
      limit,
      offset,
      expiresBefore: query.expiring_within_days ? new Date(Date.now() + query.expiring_within_days * DAY_MS) : undefined,
      createdBy: query.mine ? userId : undefined,
    });
    const owed = await this.obligations.owedByProject(organizationId, rows.map((r) => r.id));
    return { items: rows.map((r) => toListItem(r, owed, verdicts)), total };
  }

  async list(organizationId: bigint, userId: bigint, query: ListProjectsQuery): Promise<Paginated<ProjectListItem>> {
    const { items, total } = await this.rows(organizationId, userId, query, query.limit, query.offset);
    return paginate(items, total, query);
  }

  /** Tab counts: all, active, license expiring within `EXPIRING_DAYS`, switched off, drafts. */
  async summary(organizationId: bigint, userId: bigint): Promise<ProjectSummary> {
    const scope = await this.branches.scopeOf(organizationId, userId);
    const [{ byStatus, expiring }, verdicts, inScope] = await Promise.all([
      this.repo.summary(organizationId, scope, new Date(Date.now() + EXPIRING_DAYS * DAY_MS)),
      auditReportService.verdicts(organizationId, thisYear()),
      this.repo.idsIn(organizationId, scope),
    ]);
    const count = (...s: ProjectStatus[]) => byStatus.filter((r) => s.includes(r.status)).reduce((n, r) => n + r.count, 0);
    return {
      all: byStatus.reduce((n, r) => n + r.count, 0),
      active: count('ACTIVE'),
      expiring,
      suspended: count('SUSPENDED'),
      pending: count('PENDING_REVIEW'),
      draft: count('DRAFT', 'RETURNED'),
      non: [...verdicts].filter(([id, v]) => v.verdict === 'NON' && (!inScope || inScope.has(String(id)))).length,
    };
  }

  /** "ສົ່ງອອກ" — the filtered list (or the ticked rows) as Excel, Lao headers. */
  async exportXlsx(organizationId: bigint, userId: bigint, query: ExportProjectsQuery): Promise<XlsxExport> {
    const { items } = await this.rows(organizationId, userId, query, EXPORT_LIMIT, 0);
    return {
      filename: `businesses-${isoDate(new Date())}.xlsx`,
      sheets: [
        {
          name: 'ໜ່ວຍທຸລະກິດ',
          headers: ['ລະຫັດ', 'ໜ່ວຍທຸລະກິດ', 'TIN', 'ໂຄງການ', 'ຂະແໜງການ', 'ແຂວງ', 'ເມືອງ', 'ສະຖານະ', 'ໃບອະນຸຍາດໝົດ', 'ຍອດຄ້າງ (₭)'],
          rows: items.map((p) => [
            p.code,
            p.company.name,
            p.company.tin,
            p.name,
            SECTOR_LO[p.sector] ?? p.sector,
            p.province,
            p.district,
            STATUS_LO[p.status] ?? p.status,
            p.license_expiry_date,
            BigInt(p.owed),
          ]),
        },
      ],
    };
  }

  /** "ປະຫວັດ" tab: audited changes of the project and its company. */
  async history(organizationId: bigint, id: bigint): Promise<{ items: ProjectHistoryItem[] }> {
    const p = await this.load(organizationId, id);
    const rows = await this.repo.history(organizationId, id, p.company_id);
    return { items: rows.map(toHistoryItem) };
  }

  /** "ປິດໃຊ້ງານ": no new obligations; existing obligations and history stay as they are. */
  async suspend(organizationId: bigint, userId: bigint, id: bigint, reason: string): Promise<ProjectDetailView> {
    const p = await this.load(organizationId, id);
    if (!canSuspend(p.status)) throw new ConflictError(`A project in status ${p.status} cannot be switched off`);
    await this.repo.update(id, { status: 'SUSPENDED', suspended_reason: reason, suspended_at: new Date(), suspended_by: userId, updated_by: userId });
    recordAudit({
      action: AuditAction.ARCHIVE,
      entityType: AUDIT_ENTITY.PROJECT,
      entityId: id,
      entityLabel: `${p.code} ${p.name}`,
      summaryKey: 'project.suspended',
      summaryParams: { reason },
      changes: [{ field: 'status', from: p.status, to: 'SUSPENDED' }],
    });
    return this.get(organizationId, id);
  }

  /** "ເປີດໃຊ້ງານຄືນ" */
  async reactivate(organizationId: bigint, userId: bigint, id: bigint): Promise<ProjectDetailView> {
    const p = await this.load(organizationId, id);
    if (!canReactivate(p.status)) throw new ConflictError(`A project in status ${p.status} is not switched off`);
    await this.repo.update(id, { status: 'ACTIVE', suspended_reason: null, suspended_at: null, suspended_by: null, updated_by: userId });
    recordAudit({
      action: AuditAction.RESTORE,
      entityType: AUDIT_ENTITY.PROJECT,
      entityId: id,
      entityLabel: `${p.code} ${p.name}`,
      summaryKey: 'project.reactivated',
      changes: [{ field: 'status', from: p.status, to: 'ACTIVE' }],
    });
    return this.get(organizationId, id);
  }

  async get(organizationId: bigint, id: bigint): Promise<ProjectDetailView> {
    const p = await this.repo.findInOrg(organizationId, id);
    if (!p) throw new NotFoundError('Project not found');
    return this.toDetail(organizationId, p);
  }

  private async toDetail(organizationId: bigint, p: ProjectDetailRow): Promise<ProjectDetailView> {
    const [company, fileMeta, owed, approval, verdicts, complaints] = await Promise.all([
      this.companies.get(organizationId, p.company_id),
      fileRefs.metaOf(organizationId, p.documents.map((d) => d.file_id)),
      this.obligations.owedByProject(organizationId, [p.id]),
      this.approvals.latestForEntity(organizationId, ENTITY, p.id),
      auditReportService.verdicts(organizationId, thisYear(), [p.id]),
      complaintService.openOfProject(organizationId, p.id),
    ]);
    const contact = company.primary_contact;
    const sections = sectionsOf({
      company,
      project: p,
      contact: contact ? { full_name: contact.full_name, phone: contact.phone, email: contact.email } : null,
      licenses: p.licenses,
      documentCount: p.documents.length,
      schedule: p.schedules[0] ? { amount: p.schedules[0].amount, settings: settingsOf(p.schedules[0].calc_params) } : null,
    });
    const { contacts: _c, projects: _p, ...companyView } = company;
    return {
      id: p.id,
      code: p.code,
      name: p.name,
      sector: p.sector,
      status: p.status,
      capacity_value: p.capacity_value?.toString() ?? null,
      capacity_unit: p.capacity_unit,
      ...placeOf(p),
      address: p.address,
      latitude: p.latitude?.toString() ?? null,
      longitude: p.longitude?.toString() ?? null,
      start_date: isoDateOrNull(p.start_date),
      end_date: isoDateOrNull(p.end_date),
      description: p.description,
      special_conditions: p.special_conditions,
      approved_by: p.approved_by,
      approved_at: p.approved_at?.toISOString() ?? null,
      created_by: p.created_by,
      created_at: p.created_at.toISOString(),
      updated_at: p.updated_at.toISOString(),
      company: companyView,
      licenses: p.licenses.map((l) => ({
        id: l.id,
        type: l.type,
        number: l.number,
        issued_by: l.issued_by,
        issued_date: isoDateOrNull(l.issued_date),
        expiry_date: isoDateOrNull(l.expiry_date),
      })),
      documents: p.documents.map((d) => ({
        id: d.id,
        doc_type: d.doc_type,
        title: d.title,
        file_id: d.file_id,
        ...fileMeta(d.file_id),
        created_at: d.created_at.toISOString(),
      })),
      schedule: toScheduleView(p.schedules[0], p),
      owed: (owed.get(p.id.toString()) ?? 0n).toString(),
      compliance: verdicts.get(p.id.toString()) ?? NOT_ASSESSED,
      open_complaints: complaints.length,
      approval,
      suspended_reason: p.suspended_reason,
      suspended_at: p.suspended_at?.toISOString() ?? null,
      sections,
      missing_sections: missingRequired(sections),
      editable: isEditable(p.status),
    };
  }

  /** Load a live project or 404; optionally require an editable status. */
  private async load(organizationId: bigint, id: bigint, opts: { editable?: boolean } = {}) {
    const p = await this.repo.findInOrg(organizationId, id);
    if (!p) throw new NotFoundError('Project not found');
    if (opts.editable && !isEditable(p.status)) {
      throw new ConflictError(`A project in status ${p.status} cannot be edited`);
    }
    return p;
  }

  /** Start a registration: link (BU-13) or create the company, then a DRAFT project. */
  async create(organizationId: bigint, userId: bigint, input: CreateProjectInput): Promise<ProjectDetailView> {
    const place = await this.geo.placePatch(organizationId, input);
    const id = await withTransaction(async (tx) => {
      const company = input.company_id
        ? await this.companies.requireIn(tx, organizationId, input.company_id)
        : await this.companies.createIn(tx, organizationId, userId, input.company!);
      const code = formatDocumentNo('PRJ', await nextDocumentNo(tx, organizationId, 'PRJ'));
      const { company_id: _cid, company: _c, name, ...fields } = input;
      const project = await this.repo.withDb(tx).create({
        organization_id: organizationId,
        company_id: company.id,
        code,
        name: name ?? company.name,
        ...projectData(withoutPlace(fields)),
        ...place,
        sector: fields.sector,
        status: 'DRAFT',
        created_by: userId,
        updated_by: userId,
      });
      recordAudit({
        action: AuditAction.CREATE,
        entityType: AUDIT_ENTITY.PROJECT,
        entityId: project.id,
        entityLabel: `${project.code} ${project.name}`,
        after: { code: project.code, name: project.name, company: company.name, sector: project.sector },
      });
      return project.id;
    });
    return this.get(organizationId, id);
  }

  /** Sections 1, 2 and the special conditions of 4. */
  async update(organizationId: bigint, userId: bigint, id: bigint, input: UpdateProjectInput): Promise<ProjectDetailView> {
    const before = await this.load(organizationId, id, { editable: true });
    const place = await this.geo.placePatch(organizationId, input, placeOf(before));
    await this.repo.update(id, { ...projectData(withoutPlace(input)), ...place, updated_by: userId });
    recordAudit({
      action: AuditAction.UPDATE,
      entityType: AUDIT_ENTITY.PROJECT,
      entityId: id,
      entityLabel: `${before.code} ${input.name ?? before.name}`,
      before: Object.fromEntries(Object.keys(input).map((k) => [k, (before as Record<string, unknown>)[k]])),
      after: input as Record<string, unknown>,
    });
    return this.get(organizationId, id);
  }

  /** Section 4 — replace the license set. A number already used by another project is a 409. */
  async putLicenses(organizationId: bigint, userId: bigint, id: bigint, input: PutLicensesInput): Promise<ProjectDetailView> {
    await this.load(organizationId, id, { editable: true });
    const seen = new Set<string>();
    for (const l of input.licenses) {
      const key = `${l.type}:${l.number}`;
      if (seen.has(key)) throw new BadRequestError(`License ${l.number} is listed twice`);
      seen.add(key);
      const clash = await this.repo.findLicenseClash(organizationId, id, l.type, l.number);
      if (clash) throw new ConflictError(`License ${l.number} is already registered on project ${clash.project.code}`);
    }
    await withTransaction(async (tx) => {
      const repo = this.repo.withDb(tx);
      await repo.replaceLicenses(
        organizationId,
        id,
        userId,
        input.licenses.map((l) => ({
          type: l.type,
          number: l.number,
          issued_by: l.issued_by ?? null,
          issued_date: parseOptionalDate(l.issued_date) ?? null,
          expiry_date: parseOptionalDate(l.expiry_date) ?? null,
        })),
      );
      await repo.update(id, { updated_by: userId });
    });
    return this.get(organizationId, id);
  }

  /**
   * Sections 5 + 6 — upsert the project's registration schedule. Frequency and amount are
   * columns (the obligations module reads them); the rest goes to `calc_params`.
   */
  async putSchedule(organizationId: bigint, userId: bigint, id: bigint, input: ScheduleInput): Promise<ProjectDetailView> {
    const p = await this.load(organizationId, id, { editable: true });
    const current = p.schedules[0];
    const frequency = input.frequency ?? current?.frequency ?? 'MONTHLY';
    const type = await this.repo.typeForFrequency(organizationId, frequency);
    if (!type) throw new BadRequestError('No obligation type is configured for this organization');

    const { frequency: _f, calc_method, amount, auto_generate, ...settings } = input;
    const merged = alignPayMethod({ ...settingsOf(current?.calc_params), ...settings });
    const data = {
      frequency,
      obligation_type_id: type.id,
      ...(calc_method !== undefined ? { calc_method } : {}),
      ...(amount !== undefined ? { amount: BigInt(amount) } : {}),
      ...(auto_generate !== undefined ? { is_active: auto_generate } : {}),
      ...resumeFrom(current, auto_generate, frequency),
      calc_params: merged as object,
      updated_by: userId,
    };
    if (current) {
      await this.repo.updateSchedule(current.id, data);
    } else {
      await this.repo.createSchedule({
        organization_id: organizationId,
        project_id: id,
        start_date: p.start_date ?? todayUtc(),
        amount: 0n,
        created_by: userId,
        ...data,
      });
    }
    recordAudit({
      action: AuditAction.UPDATE,
      entityType: AUDIT_ENTITY.PROJECT,
      entityId: id,
      entityLabel: `${p.code} ${p.name}`,
      after: { schedule: input as Record<string, unknown> },
    });
    return this.get(organizationId, id);
  }

  /** Section 6 — attach an uploaded file (`POST /files` first). Allowed in any live status. */
  async addDocument(organizationId: bigint, userId: bigint, id: bigint, input: AddDocumentInput): Promise<ProjectDetailView> {
    await this.load(organizationId, id);
    if (!(await fileRefs.allExist(organizationId, [input.file_id]))) throw new BadRequestError('File not found — upload it first');
    await this.repo.addDocument({
      organization_id: organizationId,
      project_id: id,
      doc_type: input.doc_type,
      title: input.title ?? null,
      file_id: input.file_id,
      created_by: userId,
    });
    return this.get(organizationId, id);
  }

  async removeDocument(organizationId: bigint, id: bigint, docId: bigint): Promise<ProjectDetailView> {
    const p = await this.load(organizationId, id);
    if (!isEditable(p.status)) throw new ConflictError('Documents of a submitted project cannot be removed');
    const doc = await this.repo.findDocument(id, docId);
    if (!doc) throw new NotFoundError('Document not found');
    await this.repo.removeDocument(docId);
    return this.get(organizationId, id);
  }

  async remove(organizationId: bigint, userId: bigint, id: bigint): Promise<void> {
    const p = await this.load(organizationId, id);
    if (!DELETABLE.includes(p.status)) throw new ConflictError('Only a draft can be deleted');
    await this.repo.softDelete(id, userId);
    recordAudit({ action: AuditAction.DELETE, entityType: AUDIT_ENTITY.PROJECT, entityId: id, entityLabel: `${p.code} ${p.name}` });
  }

  /**
   * "ສົ່ງຂໍອະນຸມັດ" — sections 1–5 complete → PENDING_REVIEW + a PROJECT_REGISTER request that
   * follows the published approval workflow (else the built-in chain).
   */
  async submit(organizationId: bigint, userId: bigint, id: bigint): Promise<ProjectDetailView> {
    const detail = await this.get(organizationId, id);
    if (!SUBMITTABLE.includes(detail.status as ProjectStatus)) {
      throw new ConflictError(`A project in status ${detail.status} cannot be submitted`);
    }
    if (detail.missing_sections.length) {
      throw new IncompleteSectionsError('Complete sections 1–5 before submitting', { missing_sections: detail.missing_sections });
    }
    await withTransaction(async (tx) => {
      await this.approvals.start(tx, {
        organizationId,
        type: 'PROJECT_REGISTER',
        entityType: ENTITY,
        entityId: id,
        submittedBy: userId,
      });
      await this.repo.withDb(tx).update(id, { status: 'PENDING_REVIEW', updated_by: userId });
    });
    this.auditStatus(detail, 'PENDING_REVIEW');
    return this.get(organizationId, id);
  }

  /**
   * A decision on the open registration request: the last approval activates the business, a
   * return reopens it for correction, a rejection closes it.
   */
  async decide(organizationId: bigint, actor: Actor, id: bigint, decision: Decision, comment?: string): Promise<ProjectDetailView> {
    const p = await this.load(organizationId, id);
    if (p.status !== 'PENDING_REVIEW') throw new ConflictError('This registration is not waiting for approval');
    const to = await withTransaction(async (tx) => {
      const { outcome } = await this.approvals.decideForEntity(tx, ENTITY, id, {
        organizationId,
        actorId: actor.id,
        permissions: actor.permissions,
        decision,
        comment,
      });
      const next = REGISTER_OUTCOME[outcome];
      if (!next) return null;
      const approved = next === 'ACTIVE' ? { approved_by: actor.id, approved_at: new Date() } : {};
      await this.repo.withDb(tx).update(id, { status: next, ...approved, updated_by: actor.id });
      return next;
    });
    if (to) this.auditStatus(p, to);
    return this.get(organizationId, id);
  }

  private auditStatus(p: { id: bigint; code: string; name: string; status: string }, to: ProjectStatus) {
    recordAudit({
      action: AuditAction.UPDATE,
      entityType: AUDIT_ENTITY.PROJECT,
      entityId: p.id,
      entityLabel: `${p.code} ${p.name}`,
      changes: [{ field: 'status', from: p.status, to }],
    });
  }
}

export const projectService = new ProjectService();
