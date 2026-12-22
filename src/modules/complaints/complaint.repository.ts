import { AUDIT_ENTITY } from '@/common/audit';
import { ALL_BRANCHES, type DataScope } from '@/common/access/data-scope';
import { complaintScope, projectScope } from '@/common/access/scope-where';
import type { ComplaintStatus, Prisma } from '@/generated/prisma/client';
import { BaseRepository } from '@/infra/prisma';
import { DONE_STATUSES, OPEN_STATUSES, type ComplaintTab } from '@/modules/complaints/complaint.rules';
import type { ComplaintFilters } from '@/modules/complaints/complaint.schema';

const OPTIONS_LIMIT = 20;

const projectSelect = {
  select: { id: true, code: true, name: true, province: true, company: { select: { id: true, name: true, tin: true, branch_id: true } } },
} satisfies Prisma.ProjectDefaultArgs;

const rowInclude = { project: projectSelect } satisfies Prisma.ComplaintInclude;
const detailInclude = {
  project: projectSelect,
  entries: { orderBy: [{ date: 'desc' }, { id: 'desc' }] },
  files: { orderBy: { id: 'asc' } },
} satisfies Prisma.ComplaintInclude;

/** Live complaints of the organization inside the branch data scope. */
const live = (organizationId: bigint, scope: DataScope): Prisma.ComplaintWhereInput => ({
  organization_id: organizationId,
  deleted_at: null,
  AND: [complaintScope(scope)],
});

function tabWhere(tab: ComplaintTab, today: Date): Prisma.ComplaintWhereInput {
  const open = { status: { in: OPEN_STATUSES } };
  if (tab === 'open') return open;
  if (tab === 'unassigned') return { ...open, officer_id: null };
  if (tab === 'late') return { ...open, due_date: { lt: today } };
  return { status: { in: [...DONE_STATUSES] } };
}

/** Complaints, their investigation entries and files. */
export class ComplaintRepository extends BaseRepository {
  private where(organizationId: bigint, scope: DataScope, f: ComplaintFilters, today: Date, withTab = true): Prisma.ComplaintWhereInput {
    return {
      ...live(organizationId, scope),
      ...(withTab && f.tab ? tabWhere(f.tab, today) : {}),
      ...(f.category ? { category: f.category } : {}),
      ...(f.priority ? { priority: f.priority } : {}),
      ...(f.status ? { status: f.status } : {}),
      ...(f.officer_id ? { officer_id: f.officer_id } : {}),
      ...(f.project_id ? { project_id: f.project_id } : {}),
      ...(f.q
        ? {
            OR: [
              { code: { contains: f.q, mode: 'insensitive' } },
              { title: { contains: f.q, mode: 'insensitive' } },
              { project: { name: { contains: f.q, mode: 'insensitive' } } },
              { project: { company: { name: { contains: f.q, mode: 'insensitive' } } } },
            ],
          }
        : {}),
    };
  }

  list(organizationId: bigint, scope: DataScope, f: ComplaintFilters, today: Date, page: { limit: number; offset: number }) {
    const where = this.where(organizationId, scope, f, today);
    return Promise.all([
      this.db.complaint.findMany({ where, include: rowInclude, orderBy: [{ received_date: 'desc' }, { id: 'desc' }], take: page.limit, skip: page.offset }),
      this.db.complaint.count({ where }),
    ]);
  }

  byIds(organizationId: bigint, scope: DataScope, ids: bigint[]) {
    return this.db.complaint.findMany({ where: { ...live(organizationId, scope), id: { in: ids } }, include: rowInclude, orderBy: { received_date: 'desc' } });
  }

  /** The tab counts — the search and filters apply, the tab does not. */
  async countTabs(organizationId: bigint, scope: DataScope, f: ComplaintFilters, today: Date): Promise<Record<ComplaintTab | 'all', number>> {
    const base = this.where(organizationId, scope, f, today, false);
    const count = (extra: Prisma.ComplaintWhereInput) => this.db.complaint.count({ where: { AND: [base, extra] } });
    const [all, open, unassigned, late, done] = await Promise.all([
      count({}),
      count(tabWhere('open', today)),
      count(tabWhere('unassigned', today)),
      count(tabWhere('late', today)),
      count(tabWhere('done', today)),
    ]);
    return { all, open, unassigned, late, done };
  }

  find(organizationId: bigint, id: bigint) {
    // The `/:id` routes check the branch scope before this runs.
    return this.db.complaint.findFirst({ where: { ...live(organizationId, ALL_BRANCHES), id }, include: detailInclude });
  }

  /** Every live complaint (with its business) — the overview's figures. */
  all(organizationId: bigint, scope: DataScope) {
    return this.db.complaint.findMany({ where: live(organizationId, scope), include: rowInclude, orderBy: { received_date: 'desc' } });
  }

  /** Received in a period, or decided in it — the report. */
  forReport(organizationId: bigint, scope: DataScope, from: Date, to: Date, category?: Prisma.ComplaintWhereInput['category']) {
    return this.db.complaint.findMany({
      where: {
        ...live(organizationId, scope),
        ...(category ? { category } : {}),
        OR: [{ received_date: { gte: from, lte: to } }, { decided_at: { gte: from } }],
      },
      select: { category: true, received_date: true, due_date: true, decided_at: true, outcome: true },
    });
  }

  /** Other complaints from the same phone / email — "ຄຳຮ້ອງກ່ອນໜ້າ". */
  sameComplainant(organizationId: bigint, scope: DataScope, id: bigint, phone: string | null, email: string | null) {
    const who = [...(phone ? [{ complainant_phone: phone }] : []), ...(email ? [{ complainant_email: email }] : [])];
    if (!who.length) return Promise.resolve([]);
    return this.db.complaint.findMany({
      where: { ...live(organizationId, scope), id: { not: id }, OR: who },
      select: { id: true, code: true, received_date: true, status: true },
      orderBy: { received_date: 'desc' },
      take: 5,
    });
  }

  /** Open complaints about a business — the audit detail's "ຄຳຮ້ອງທຸກທີ່ກ່ຽວຂ້ອງ". */
  openOfProject(organizationId: bigint, projectId: bigint) {
    return this.db.complaint.findMany({
      // Asked from a business / audit page whose route already checked the branch scope.
      where: { ...live(organizationId, ALL_BRANCHES), project_id: projectId, status: { in: OPEN_STATUSES } },
      select: { id: true, code: true, title: true, status: true },
      orderBy: { received_date: 'desc' },
      take: 5,
    });
  }

  project(organizationId: bigint, id: bigint) {
    return this.db.project.findFirst({ where: { id, organization_id: organizationId, deleted_at: null }, select: { id: true, name: true, company_id: true } });
  }

  projectOptions(organizationId: bigint, scope: DataScope, q?: string) {
    return this.db.project.findMany({
      where: {
        organization_id: organizationId,
        ...projectScope(scope),
        deleted_at: null,
        ...(q
          ? {
              OR: [
                { name: { contains: q, mode: 'insensitive' } },
                { code: { contains: q, mode: 'insensitive' } },
                { company: { name: { contains: q, mode: 'insensitive' } } },
                { company: { tin: { contains: q } } },
              ],
            }
          : {}),
      },
      ...projectSelect,
      orderBy: { name: 'asc' },
      take: OPTIONS_LIMIT,
    });
  }

  /** Open complaints per officer — the assign dialog and the workload card. */
  openPerOfficer(organizationId: bigint, scope: DataScope) {
    return this.db.complaint.groupBy({
      by: ['officer_id'],
      where: { ...live(organizationId, scope), status: { in: OPEN_STATUSES }, officer_id: { not: null } },
      _count: { _all: true },
    });
  }

  create(data: Prisma.ComplaintUncheckedCreateInput) {
    return this.db.complaint.create({ data, select: { id: true } });
  }

  update(id: bigint, data: Prisma.ComplaintUncheckedUpdateInput) {
    return this.db.complaint.update({ where: { id }, data });
  }

  /** Move only from the expected status — a compare-and-swap against two people acting at once. */
  move(id: bigint, from: ComplaintStatus, data: Prisma.ComplaintUncheckedUpdateManyInput) {
    return this.db.complaint.updateMany({ where: { id, status: from, deleted_at: null }, data });
  }

  addEntry(data: Prisma.ComplaintEntryUncheckedCreateInput) {
    return this.db.complaintEntry.create({ data });
  }

  addFiles(data: Prisma.ComplaintFileCreateManyInput[]) {
    return this.db.complaintFile.createMany({ data });
  }

  /** The complaint's rows in the activity log, newest first — the "ປະຫວັດ" tab. */
  history(organizationId: bigint, id: bigint) {
    return this.db.auditLog.findMany({
      where: { organization_id: organizationId, entity_type: AUDIT_ENTITY.COMPLAINT, entity_id: id.toString() },
      select: { id: true, action: true, summary_key: true, summary_params: true, actor_name: true, created_at: true },
      orderBy: { created_at: 'desc' },
    });
  }
}

export type ComplaintRow = Awaited<ReturnType<ComplaintRepository['list']>>[0][number];
export type ComplaintDetailRow = NonNullable<Awaited<ReturnType<ComplaintRepository['find']>>>;

export const complaintRepository = new ComplaintRepository();
