import type { Frequency, ProjectStatus } from '@/generated/prisma/client';
import { currentCycle, dayAfter } from '@/modules/obligations/obligation.rules';
import { AuditAction } from '@/generated/prisma/client';
import { AUDIT_ENTITY, recordAudit } from '@/common/audit';
import { BadRequestError, ConflictError, IncompleteSectionsError, NotFoundError } from '@/common/errors';
import { formatDocumentNo, nextDocumentNo } from '@/common/sequence/document-number';
import { isoDate, parseDate, todayUtc } from '@/common/utils/date-only';
import { paginate, type Paginated } from '@/common/utils/pagination';
import { withTransaction } from '@/infra/prisma';
import { companyService, type CompanyService } from '@/modules/companies/company.service';
import { geoService, type GeoService, placeOf, withoutPlace } from '@/modules/geo/geo.service';
import {
  type ProjectDetailRow,
  type ProjectListRow,
  type ProjectRepository,
  projectRepository,
} from '@/modules/projects/project.repository';
import {
  alignPayMethod,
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
  ListProjectsQuery,
  PutLicensesInput,
  ScheduleInput,
  UpdateProjectInput,
} from '@/modules/projects/project.schema';
import type { ProjectDetailView, ProjectListItem, ProjectScheduleView } from '@/modules/projects/project.types';

// 24 \times 60 \times 60 \times 1000 = 86,400,000
const DAY_MS = 86_400_000;

const isoDateOrNull = (d: Date | null): string | null => (d ? isoDate(d) : null);
/** `undefined` = leave as is, `null` = clear, a string = set. */
const parseOptionalDate = (s: string | null | undefined): Date | null | undefined =>
  s === undefined ? undefined : s === null ? null : parseDate(s);

function toListItem(p: ProjectListRow): ProjectListItem {
  return {
    id: p.id,
    code: p.code,
    name: p.name,
    sector: p.sector,
    status: p.status,
    province: p.province,
    capacity_value: p.capacity_value?.toString() ?? null,
    capacity_unit: p.capacity_unit,
    company: p.company,
    license_expiry_date: isoDateOrNull(p.licenses[0]?.expiry_date ?? null),
    updated_at: p.updated_at.toISOString(),
  };
}

const settingsOf = (raw: unknown): ScheduleSettings =>
  raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as ScheduleSettings) : {};

function toScheduleView(s: ProjectDetailRow['schedules'][number] | undefined): ProjectScheduleView | null {
  if (!s) return null;
  const p = settingsOf(s.calc_params);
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
    next_cycle_start: s.last_generated_to ? isoDate(dayAfter(s.last_generated_to)) : null,
  };
}

/**
 * Resuming paused cycles continues from the CURRENT cycle: the cycles that passed while paused
 * are skipped, not billed in one burst.
 */
function resumeFrom(
  current: { is_active: boolean; last_generated_to: Date | null } | undefined,
  autoGenerate: boolean | undefined,
  frequency: Frequency,
) {
  if (!autoGenerate || !current || current.is_active || !current.last_generated_to) return {};
  const skipTo = new Date(currentCycle(new Date(), frequency, 1).start.getTime() - 86_400_000);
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
  ) {}

  async list(organizationId: bigint, userId: bigint, query: ListProjectsQuery): Promise<Paginated<ProjectListItem>> {
    const [rows, total] = await this.repo.list(organizationId, {
      ...query,
      expiresBefore: query.expiring_within_days ? new Date(Date.now() + query.expiring_within_days * DAY_MS) : undefined,
      createdBy: query.mine ? userId : undefined,
    });
    return paginate(rows.map(toListItem), total, query);
  }

  async get(organizationId: bigint, id: bigint): Promise<ProjectDetailView> {
    const p = await this.repo.findInOrg(organizationId, id);
    if (!p) throw new NotFoundError('Project not found');
    return this.toDetail(organizationId, p);
  }

  private async toDetail(organizationId: bigint, p: ProjectDetailRow): Promise<ProjectDetailView> {
    const [company, files] = await Promise.all([
      this.companies.get(organizationId, p.company_id),
      this.repo.filesByIds(organizationId, p.documents.map((d) => d.file_id)),
    ]);
    const fileById = new Map(files.map((f) => [f.id.toString(), f]));
    const contact = company.primary_contact;
    const sections = sectionsOf({
      company,
      project: p,
      contact: contact ? { full_name: contact.full_name, phone: contact.phone } : null,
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
      documents: p.documents.map((d) => {
        const f = fileById.get(d.file_id.toString());
        return {
          id: d.id,
          doc_type: d.doc_type,
          title: d.title,
          file_id: d.file_id,
          filename: f?.filename ?? null,
          content_type: f?.content_type ?? null,
          size_bytes: f?.size_bytes ?? null,
          created_at: d.created_at.toISOString(),
        };
      }),
      schedule: toScheduleView(p.schedules[0]),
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
   * Sections 5 + 7 — upsert the project's registration schedule. Frequency and amount are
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
    if (!(await this.repo.findFile(organizationId, input.file_id))) throw new BadRequestError('File not found — upload it first');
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

  /** BU-11: sections 1–4 complete → ACTIVE straight away (registration needs no approval). */
  async submit(organizationId: bigint, userId: bigint, id: bigint): Promise<ProjectDetailView> {
    const detail = await this.get(organizationId, id);
    if (!SUBMITTABLE.includes(detail.status as ProjectStatus)) {
      throw new ConflictError(`A project in status ${detail.status} cannot be submitted`);
    }
    if (detail.missing_sections.length) {
      throw new IncompleteSectionsError('Complete sections 1–4 before submitting', { missing_sections: detail.missing_sections });
    }
    await this.repo.update(id, { status: 'ACTIVE', approved_by: userId, approved_at: new Date(), updated_by: userId });
    recordAudit({
      action: AuditAction.UPDATE,
      entityType: AUDIT_ENTITY.PROJECT,
      entityId: id,
      entityLabel: `${detail.code} ${detail.name}`,
      changes: [{ field: 'status', from: detail.status, to: 'ACTIVE' }],
    });
    return this.get(organizationId, id);
  }
}

export const projectService = new ProjectService();
