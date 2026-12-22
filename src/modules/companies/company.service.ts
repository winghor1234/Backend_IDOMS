import type { CompanyContact, Prisma } from '@/generated/prisma/client';
import { inScope } from '@/common/access/data-scope';
import { AuditAction } from '@/generated/prisma/client';
import { AUDIT_ENTITY, recordAudit } from '@/common/audit';
import { DuplicateTinError, NotFoundError } from '@/common/errors';
import { paginate, type Paginated } from '@/common/utils/pagination';
import { withTransaction } from '@/infra/prisma';
import { branchService, type BranchService } from '@/modules/branches/branch.service';
import { geoService, type GeoService, placeOf, withoutPlace } from '@/modules/geo/geo.service';
import {
  type CompanyDetailRow,
  type CompanyRepository,
  type CompanyRow,
  companyRepository,
} from '@/modules/companies/company.repository';
import type {
  CompanyFieldsInput,
  DuplicatesQuery,
  ListCompaniesQuery,
  PrimaryContactInput,
  UpdateCompanyInput,
} from '@/modules/companies/company.schema';
import type {
  CompanyContactView,
  CompanyDetailView,
  CompanyProjectSummary,
  CompanyView,
  DuplicateHit,
} from '@/modules/companies/company.types';

function contactView(c: CompanyContact): CompanyContactView {
  return {
    id: c.id,
    full_name: c.full_name,
    position: c.position,
    phone: c.phone,
    whatsapp: c.whatsapp,
    email: c.email,
    is_primary: c.is_primary,
    receive_reminders: c.receive_reminders,
  };
}

type TinClash = NonNullable<Awaited<ReturnType<CompanyRepository['findByTin']>>>;

function toView(c: CompanyRow): CompanyView {
  const primary = c.contacts.find((x) => x.is_primary) ?? null;
  return {
    id: c.id,
    tin: c.tin,
    enterprise_no: c.enterprise_no,
    name: c.name,
    name_en: c.name_en,
    address: c.address,
    ...placeOf(c),
    phone: c.phone,
    email: c.email,
    note: c.note,
    branch: c.branch,
    created_at: c.created_at.toISOString(),
    updated_at: c.updated_at.toISOString(),
    primary_contact: primary ? contactView(primary) : null,
    project_count: c._count.projects,
  };
}

function projectsOf(c: CompanyDetailRow): CompanyProjectSummary[] {
  return c.projects.map((p) => ({ id: p.id, code: p.code, name: p.name, sector: p.sector, status: p.status, province: p.province }));
}

/** A match in another branch: only who and where — no contacts, no projects, no link (data scope). */
function otherBranchHit(hit: Omit<DuplicateHit, 'projects' | 'other_branch'>): DuplicateHit {
  return { ...hit, address: null, phone: null, email: null, note: null, primary_contact: null, projects: [], other_branch: true };
}

function toDetail(c: CompanyDetailRow): CompanyDetailView {
  return { ...toView(c), contacts: c.contacts.map(contactView), projects: projectsOf(c) };
}

/** ໜ່ວຍທຸລະກິດ — the legal company (unique TIN per org). Projects hang off it. */
export class CompanyService {
  constructor(
    private readonly repo: CompanyRepository = companyRepository,
    private readonly geo: GeoService = geoService,
    private readonly branches: BranchService = branchService,
  ) {}

  async list(organizationId: bigint, userId: bigint, query: ListCompaniesQuery): Promise<Paginated<CompanyView>> {
    const scope = await this.branches.scopeOf(organizationId, userId);
    const [rows, total] = await this.repo.list(organizationId, { ...query, scope });
    return paginate(rows.map(toView), total, query);
  }

  async get(organizationId: bigint, id: bigint): Promise<CompanyDetailView> {
    const c = await this.repo.findInOrg(organizationId, id);
    if (!c) throw new NotFoundError('Company not found');
    return toDetail(c);
  }

  /** BU-1 / BU-2 / §9.7 — same TIN blocks a new company; a similar name is a warning. */
  async findDuplicates(organizationId: bigint, userId: bigint, query: DuplicatesQuery): Promise<DuplicateHit[]> {
    const ids = await this.repo.findDuplicateIds(organizationId, query.name, query.tin);
    if (!ids.length) return [];
    const [rows, scope] = await Promise.all([
      this.repo.findManyDetailed(organizationId, ids),
      this.branches.scopeOf(organizationId, userId),
    ]);
    const byId = new Map(rows.map((r) => [r.id.toString(), r]));
    const tin = query.tin?.trim();
    return ids
      .map((id) => byId.get(id.toString()))
      .filter((r): r is CompanyDetailRow => Boolean(r))
      .map((r) => {
        const hit = { ...toView(r), match: tin && r.tin === tin ? ('TIN' as const) : ('NAME' as const) };
        return inScope(scope, r.branch_id) ? { ...hit, projects: projectsOf(r), other_branch: false } : otherBranchHit(hit);
      });
  }

  /**
   * Create a company inside the caller's transaction (registration creates company + project
   * atomically). A TIN that already exists is a 409 carrying the existing id, so the UI can
   * offer "link to the existing company" instead.
   */
  async createIn(tx: Prisma.TransactionClient, organizationId: bigint, userId: bigint, input: CompanyFieldsInput) {
    const repo = this.repo.withDb(tx);
    const clash = await repo.findByTin(organizationId, input.tin);
    if (clash) throw await this.tinTaken(organizationId, userId, clash);
    const place = await this.geo.placePatch(organizationId, input);
    const branch_id = await this.branches.companyBranch(organizationId, userId, input.branch_id);
    const company = await repo.create({
      organization_id: organizationId,
      ...withoutPlace(input),
      ...place,
      branch_id,
      created_by: userId,
      updated_by: userId,
    });
    recordAudit({
      action: AuditAction.CREATE,
      entityType: AUDIT_ENTITY.COMPANY,
      entityId: company.id,
      entityLabel: company.name,
      after: { tin: company.tin, name: company.name },
    });
    return company;
  }

  /** 409 `duplicate_tin`: the existing business to link to — or, in another branch, only that branch's name. */
  private async tinTaken(organizationId: bigint, userId: bigint, clash: TinClash): Promise<DuplicateTinError> {
    const scope = await this.branches.scopeOf(organizationId, userId);
    if (!inScope(scope, clash.branch_id)) return new DuplicateTinError(undefined, { other_branch: clash.branch?.name ?? null });
    return new DuplicateTinError(undefined, { company_id: clash.id.toString(), deleted: clash.deleted_at !== null });
  }

  /** Existence check for linking a project to a company (BU-13: link, don't duplicate). */
  async requireIn(tx: Prisma.TransactionClient, organizationId: bigint, id: bigint) {
    const c = await this.repo.withDb(tx).findInOrg(organizationId, id);
    if (!c) throw new NotFoundError('Company not found');
    return c;
  }

  async update(organizationId: bigint, userId: bigint, id: bigint, input: UpdateCompanyInput): Promise<CompanyDetailView> {
    const existing = await this.repo.findInOrg(organizationId, id);
    if (!existing) throw new NotFoundError('Company not found');
    if (input.tin && input.tin !== existing.tin) {
      const clash = await this.repo.findByTin(organizationId, input.tin);
      if (clash && clash.id !== id) throw await this.tinTaken(organizationId, userId, clash);
    }
    const place = await this.geo.placePatch(organizationId, input, placeOf(existing));
    const branch_id = await this.branches.companyBranch(organizationId, userId, input.branch_id, existing.branch_id);
    await this.repo.update(id, { ...withoutPlace(input), ...place, branch_id, updated_by: userId });
    recordAudit({
      action: AuditAction.UPDATE,
      entityType: AUDIT_ENTITY.COMPANY,
      entityId: id,
      entityLabel: input.name ?? existing.name,
      before: pick(existing, Object.keys(input)),
      after: input as Record<string, unknown>,
    });
    return this.get(organizationId, id);
  }

  /** Registration section 3: create or replace the company's primary contact. */
  async setPrimaryContact(organizationId: bigint, id: bigint, input: PrimaryContactInput): Promise<CompanyDetailView> {
    await withTransaction(async (tx) => {
      const repo = this.repo.withDb(tx);
      const company = await repo.findInOrg(organizationId, id);
      if (!company) throw new NotFoundError('Company not found');
      const current = await repo.findPrimaryContact(id);
      const data = {
        full_name: input.full_name,
        position: input.position ?? null,
        phone: input.phone,
        whatsapp: input.whatsapp ?? null,
        email: input.email ?? null,
        ...(input.receive_reminders !== undefined ? { receive_reminders: input.receive_reminders } : {}),
      };
      if (current) await repo.updateContact(current.id, data);
      else await repo.createContact({ organization_id: organizationId, company_id: id, is_primary: true, ...data });
    });
    return this.get(organizationId, id);
  }
}

function pick(row: Record<string, unknown>, keys: string[]): Record<string, unknown> {
  return Object.fromEntries(keys.map((k) => [k, row[k]]));
}

export const companyService = new CompanyService();
