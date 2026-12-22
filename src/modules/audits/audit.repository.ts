import type { AuditVerdict, Prisma } from '@/generated/prisma/client';
import type { DataScope } from '@/common/access/data-scope';
import { auditScope, projectScope } from '@/common/access/scope-where';
import { AUDIT_ENTITY } from '@/common/audit';
import { BaseRepository } from '@/infra/prisma';
import type { AuditTab } from '@/modules/audits/audit.rules';
import type { AuditFilters } from '@/modules/audits/audit.schema';

const OPTIONS_LIMIT = 30;

const projectSelect = {
  select: {
    id: true,
    code: true,
    name: true,
    sector: true,
    province: true,
    district: true,
    company: { select: { id: true, name: true, tin: true } },
  },
} satisfies Prisma.ProjectDefaultArgs;

const rowInclude = { project: projectSelect } satisfies Prisma.AuditInclude;

const detailInclude = {
  project: projectSelect,
  members: { orderBy: { id: 'asc' } },
  items: { orderBy: { code: 'asc' } },
  evidence: { orderBy: { id: 'asc' } },
  findings: { orderBy: { id: 'asc' } },
} satisfies Prisma.AuditInclude;

const tabWhere = (tab: AuditTab): Prisma.AuditWhereInput =>
  tab === 'WAIT' ? { status: 'OPEN' } : { status: 'SUBMITTED', verdict: tab };

/** Audits, their items, evidence and findings. */
export class AuditRepository extends BaseRepository {
  private where(organizationId: bigint, scope: DataScope, f: AuditFilters, withTab = true): Prisma.AuditWhereInput {
    return {
      organization_id: organizationId,
      AND: [auditScope(scope)],
      ...(withTab && f.tab ? tabWhere(f.tab) : {}),
      ...(f.lead_id ? { lead_id: f.lead_id } : {}),
      ...(f.project_id ? { project_id: f.project_id } : {}),
      ...(f.province_id ? { project: { province_id: f.province_id } } : {}),
      ...(f.q
        ? {
            OR: [
              { code: { contains: f.q, mode: 'insensitive' } },
              { project: { name: { contains: f.q, mode: 'insensitive' } } },
              { project: { company: { name: { contains: f.q, mode: 'insensitive' } } } },
            ],
          }
        : {}),
    };
  }

  list(organizationId: bigint, scope: DataScope, f: AuditFilters, page: { limit: number; offset: number }) {
    const where = this.where(organizationId, scope, f);
    return Promise.all([
      this.db.audit.findMany({ where, include: rowInclude, orderBy: [{ visit_date: 'desc' }, { id: 'desc' }], take: page.limit, skip: page.offset }),
      this.db.audit.count({ where }),
    ]);
  }

  /** Rows per status + verdict for the tab counts — the search applies, the tab does not. */
  countByTab(organizationId: bigint, scope: DataScope, f: AuditFilters) {
    return this.db.audit.groupBy({ by: ['status', 'verdict'], where: this.where(organizationId, scope, f, false), _count: { _all: true } });
  }

  find(organizationId: bigint, id: bigint) {
    return this.db.audit.findFirst({ where: { id, organization_id: organizationId }, include: detailInclude });
  }

  /** The latest submitted audit of the project before `year` — the "compare" tab. */
  previous(projectId: bigint, year: number) {
    return this.db.audit.findFirst({
      where: { project_id: projectId, status: 'SUBMITTED', year: { lt: year } },
      orderBy: [{ year: 'desc' }, { submitted_at: 'desc' }],
      select: { year: true, score: true, verdict: true, items: { select: { criterion_id: true, result: true } } },
    });
  }

  /** Every audit of a year with its marks — the overview. */
  ofYear(organizationId: bigint, scope: DataScope, year: number) {
    return this.db.audit.findMany({
      where: { organization_id: organizationId, year, ...auditScope(scope) },
      include: { project: projectSelect, items: { select: { category: true, weight: true, result: true } } },
      orderBy: { visit_date: 'asc' },
    });
  }

  openFindings(organizationId: bigint, scope: DataScope) {
    return this.db.auditFinding.findMany({
      where: { organization_id: organizationId, status: 'OPEN', audit: auditScope(scope) },
      include: { audit: { select: { id: true, code: true, project: { select: { company: { select: { name: true } } } } } } },
      orderBy: { due_date: 'asc' },
    });
  }

  /** Audits of the given years (open ones too: the latest decides the chip) — the history page. */
  ofYears(organizationId: bigint, scope: DataScope, years: number[], q?: string) {
    return this.db.audit.findMany({
      where: {
        organization_id: organizationId,
        year: { in: years },
        AND: [auditScope(scope)],
        ...(q ? { project: { OR: [{ name: { contains: q, mode: 'insensitive' } }, { company: { name: { contains: q, mode: 'insensitive' } } }] } } : {}),
      },
      select: { id: true, year: true, status: true, score: true, verdict: true, submitted_at: true, visit_date: true, project: projectSelect },
      orderBy: [{ year: 'asc' }, { submitted_at: 'asc' }],
    });
  }

  /** The submitted verdicts of a year, oldest first (the last one per project wins) — compliance. */
  verdictsOf(organizationId: bigint, year: number, projectIds?: bigint[]) {
    return this.db.audit.findMany({
      where: { organization_id: organizationId, year, status: 'SUBMITTED', ...(projectIds ? { project_id: { in: projectIds } } : {}) },
      select: { project_id: true, score: true, verdict: true },
      orderBy: { submitted_at: 'asc' },
    });
  }

  /** A project an audit may be opened on: registered, with its company's primary contact. */
  project(organizationId: bigint, id: bigint) {
    return this.db.project.findFirst({
      where: { id, organization_id: organizationId, deleted_at: null },
      select: {
        id: true,
        status: true,
        sector: true,
        name: true,
        company: {
          select: {
            id: true,
            name: true,
            branch_id: true,
            contacts: { where: { deleted_at: null, is_primary: true }, select: { full_name: true }, take: 1 },
          },
        },
      },
    });
  }

  projectOptions(organizationId: bigint, scope: DataScope, q?: string) {
    return this.db.project.findMany({
      where: {
        organization_id: organizationId,
        ...projectScope(scope),
        deleted_at: null,
        status: { in: ['ACTIVE', 'SUSPENDED'] },
        ...(q ? { OR: [{ name: { contains: q, mode: 'insensitive' } }, { code: { contains: q, mode: 'insensitive' } }, { company: { name: { contains: q, mode: 'insensitive' } } }] } : {}),
      },
      select: {
        id: true,
        code: true,
        name: true,
        province: true,
        company: { select: { name: true } },
        audits: { where: { status: 'SUBMITTED' }, select: { year: true, score: true, verdict: true }, orderBy: { submitted_at: 'desc' }, take: 1 },
      },
      orderBy: { name: 'asc' },
      take: OPTIONS_LIMIT,
    });
  }

  create(data: Prisma.AuditUncheckedCreateInput) {
    return this.db.audit.create({ data, select: { id: true } });
  }

  update(id: bigint, data: Prisma.AuditUncheckedUpdateInput) {
    return this.db.audit.update({ where: { id }, data });
  }

  /** Replace the co-auditors (call inside the transaction that saves the audit). */
  async setMembers(auditId: bigint, userIds: bigint[]) {
    await this.db.auditMember.deleteMany({ where: { audit_id: auditId } });
    await this.db.auditMember.createMany({ data: userIds.map((user_id) => ({ audit_id: auditId, user_id })) });
  }

  addItems(data: Prisma.AuditItemCreateManyInput[]) {
    return this.db.auditItem.createMany({ data });
  }

  removeItems(auditId: bigint, criterionIds: bigint[]) {
    return this.db.auditItem.deleteMany({ where: { audit_id: auditId, criterion_id: { in: criterionIds } } });
  }

  saveMark(auditId: bigint, itemId: bigint, data: Prisma.AuditItemUncheckedUpdateInput) {
    return this.db.auditItem.updateMany({ where: { id: itemId, audit_id: auditId }, data });
  }

  /** Submit only while still OPEN — a compare-and-swap against a double send. */
  submit(id: bigint, data: { score: number; verdict: AuditVerdict; submitted_by: bigint }) {
    return this.db.audit.updateMany({
      where: { id, status: 'OPEN' },
      data: { ...data, status: 'SUBMITTED', submitted_at: new Date(), updated_by: data.submitted_by },
    });
  }

  upsertFinding(itemId: bigint, create: Prisma.AuditFindingUncheckedCreateInput, update: Prisma.AuditFindingUncheckedUpdateInput) {
    return this.db.auditFinding.upsert({ where: { item_id: itemId }, create, update });
  }

  /** Findings whose criterion now passes go away (resolved ones stay as history). */
  dropOpenFindings(auditId: bigint, keepItemIds: bigint[]) {
    return this.db.auditFinding.deleteMany({ where: { audit_id: auditId, status: 'OPEN', item_id: { notIn: keepItemIds } } });
  }

  addEvidence(data: Prisma.AuditEvidenceUncheckedCreateInput) {
    return this.db.auditEvidence.create({ data });
  }

  resolveFinding(auditId: bigint, findingId: bigint, userId: bigint) {
    return this.db.auditFinding.updateMany({
      where: { id: findingId, audit_id: auditId, status: 'OPEN' },
      data: { status: 'RESOLVED', resolved_at: new Date(), resolved_by: userId },
    });
  }

  /** The audit's rows in the activity log, oldest first — the "history" tab. */
  history(organizationId: bigint, id: bigint) {
    return this.db.auditLog.findMany({
      where: { organization_id: organizationId, entity_type: AUDIT_ENTITY.AUDIT, entity_id: id.toString() },
      select: { id: true, action: true, summary_key: true, summary_params: true, actor_name: true, created_at: true },
      orderBy: { created_at: 'asc' },
    });
  }
}

export type AuditRow = Awaited<ReturnType<AuditRepository['list']>>[0][number];
export type AuditDetailRow = NonNullable<Awaited<ReturnType<AuditRepository['find']>>>;
export type YearAuditRow = Awaited<ReturnType<AuditRepository['ofYear']>>[number];

export const auditRepository = new AuditRepository();
