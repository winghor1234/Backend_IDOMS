import type { ObligationStatus, Prisma } from '@/generated/prisma/client';
import { BaseRepository } from '@/infra/prisma';
import { orderByOf, type SortOrder } from '@/common/utils/sorting';
import type { OBLIGATION_SORT_FIELDS } from './obligation.schema';

const listInclude = {
  project: { select: { id: true, code: true, name: true, sector: true, province: true, company: { select: { id: true, name: true, tin: true } } } },
  obligation_type: { select: { id: true, code: true, name: true, frequency: true } },
} satisfies Prisma.ObligationInclude;

const detailInclude = {
  ...listInclude,
  history: { orderBy: { created_at: 'desc' } },
  objections: { orderBy: { id: 'desc' } },
  certificates: {
    where: { status: { not: 'REVOKED' } },
    orderBy: { id: 'desc' },
    take: 1,
    select: { id: true, code: true, status: true },
  },
  allocations: {
    orderBy: { id: 'desc' },
    select: {
      amount: true,
      payment: {
        select: {
          id: true,
          code: true,
          paid_date: true,
          channel: true,
          bank: { select: { code: true } },
          bank_reference: true,
          status: true,
          receipt_no: true,
          reject_reason: true,
          note: true,
          created_by: true,
          created_at: true,
        },
      },
    },
  },
} satisfies Prisma.ObligationInclude;

export type ObligationListRow = Prisma.ObligationGetPayload<{ include: typeof listInclude }>;
export type ObligationDetailRow = Prisma.ObligationGetPayload<{ include: typeof detailInclude }>;

export interface ObligationListFilter {
  q?: string;
  statuses?: readonly ObligationStatus[];
  project_id?: bigint;
  /** Past due and still owing (`OPEN` statuses): due_date before `overdueBefore`. */
  overdueBefore?: Date;
  openStatuses?: readonly ObligationStatus[];
  sort?: ObligationSortField;
  order?: SortOrder;
  limit: number;
  offset: number;
}

type ObligationSortField = (typeof OBLIGATION_SORT_FIELDS)[number];

const SORT_COLUMNS: Record<ObligationSortField, (o: SortOrder) => Prisma.ObligationOrderByWithRelationInput> = {
  due_date: (o) => ({ due_date: o }),
  amount: (o) => ({ amount: o }),
  balance: (o) => ({ balance: o }),
  code: (o) => ({ code: o }),
  company_name: (o) => ({ project: { company: { name: o } } }),
  created_at: (o) => ({ created_at: o }),
};

/** Obligation (+ status history) and the obligation-type catalogue. Soft-deleted rows are hidden. */
export class ObligationRepository extends BaseRepository {
  list(organizationId: bigint, f: ObligationListFilter) {
    const where: Prisma.ObligationWhereInput = {
      organization_id: organizationId,
      ...this.notDeleted,
      ...(f.statuses ? { status: { in: [...f.statuses] } } : {}),
      ...(f.project_id ? { project_id: f.project_id } : {}),
      ...(f.overdueBefore
        ? { AND: [{ due_date: { lt: f.overdueBefore } }, { status: { in: [...(f.openStatuses ?? [])] } }] }
        : {}),
      ...(f.q
        ? {
            OR: [
              { code: { contains: f.q, mode: 'insensitive' } },
              { project: { name: { contains: f.q, mode: 'insensitive' } } },
              { project: { code: { contains: f.q, mode: 'insensitive' } } },
              { project: { company: { name: { contains: f.q, mode: 'insensitive' } } } },
            ],
          }
        : {}),
    };
    return Promise.all([
      this.db.obligation.findMany({
        where,
        include: listInclude,
        orderBy: orderByOf(SORT_COLUMNS, f.sort ?? 'due_date', f.order ?? 'asc'),
        take: f.limit,
        skip: f.offset,
      }),
      this.db.obligation.count({ where }),
    ]);
  }

  findInOrg(organizationId: bigint, id: bigint) {
    return this.db.obligation.findFirst({
      where: { id, organization_id: organizationId, ...this.notDeleted },
      include: detailInclude,
    });
  }

  create(data: Prisma.ObligationUncheckedCreateInput) {
    return this.db.obligation.create({ data });
  }

  update(id: bigint, data: Prisma.ObligationUncheckedUpdateInput) {
    return this.db.obligation.update({ where: { id }, data: { ...data, version: { increment: 1 } } });
  }

  createObjection(data: Prisma.ObjectionUncheckedCreateInput) {
    return this.db.objection.create({ data });
  }

  /** The request waiting for a decision, if any. */
  findPendingObjection(obligationId: bigint) {
    return this.db.objection.findFirst({ where: { obligation_id: obligationId, status: 'PENDING' }, orderBy: { id: 'desc' } });
  }

  updateObjection(id: bigint, data: Prisma.ObjectionUncheckedUpdateInput) {
    return this.db.objection.update({ where: { id }, data });
  }

  addHistory(data: Prisma.ObligationStatusHistoryUncheckedCreateInput) {
    return this.db.obligationStatusHistory.create({ data });
  }

  findProject(organizationId: bigint, id: bigint) {
    return this.db.project.findFirst({
      where: { id, organization_id: organizationId, deleted_at: null },
      select: { id: true, code: true, name: true, status: true, company: { select: { name: true } } },
    });
  }

  /** The project's registration schedule (sections 5 + 7), if any. */
  findSchedule(projectId: bigint) {
    return this.db.obligationSchedule.findFirst({
      where: { project_id: projectId, deleted_at: null },
      orderBy: { id: 'asc' },
      select: { id: true, obligation_type_id: true, amount: true, due_day: true },
    });
  }

  /**
   * Start (or move forward) the project's automatic cycles: the next one begins the day after
   * `periodEnd`. Never moves the watermark back.
   */
  startSchedule(projectId: bigint, periodEnd: Date) {
    return this.db.obligationSchedule.updateMany({
      where: {
        project_id: projectId,
        deleted_at: null,
        OR: [{ last_generated_to: null }, { last_generated_to: { lt: periodEnd } }],
      },
      data: { last_generated_to: periodEnd },
    });
  }

  /** Started, active schedules of ACTIVE projects whose next cycle has begun by `today`. */
  dueSchedules(today: Date) {
    return this.db.obligationSchedule.findMany({
      where: {
        is_active: true,
        deleted_at: null,
        frequency: { not: 'ONE_TIME' },
        last_generated_to: { not: null, lt: today },
        project: { status: 'ACTIVE', deleted_at: null },
      },
      select: {
        id: true,
        organization_id: true,
        project_id: true,
        obligation_type_id: true,
        frequency: true,
        amount: true,
        due_day: true,
        end_date: true,
        last_generated_to: true,
        obligation_type: { select: { default_due_day: true } },
        project: { select: { company: { select: { name: true } } } },
      },
    });
  }

  /** Compare-and-swap the watermark: false when another run already took this cycle. */
  async advanceSchedule(id: bigint, from: Date, to: Date): Promise<boolean> {
    const r = await this.db.obligationSchedule.updateMany({
      where: { id, last_generated_to: from },
      data: { last_generated_to: to },
    });
    return r.count === 1;
  }

  listTypes(organizationId: bigint) {
    return this.db.obligationType.findMany({
      where: { organization_id: organizationId, is_active: true },
      orderBy: [{ sort_order: 'asc' }, { id: 'asc' }],
      select: { id: true, code: true, name: true, frequency: true, default_due_day: true },
    });
  }

  findType(organizationId: bigint, id: bigint) {
    return this.db.obligationType.findFirst({ where: { id, organization_id: organizationId, is_active: true } });
  }

  /** Count + balance per status, and the overdue slice — the dashboard figures. */
  async stats(organizationId: bigint, overdueBefore: Date, openStatuses: readonly ObligationStatus[]) {
    const base = { organization_id: organizationId, ...this.notDeleted };
    const [byStatus, overdue] = await Promise.all([
      this.db.obligation.groupBy({ by: ['status'], where: base, _count: { _all: true }, _sum: { balance: true } }),
      this.db.obligation.aggregate({
        where: { ...base, due_date: { lt: overdueBefore }, status: { in: [...openStatuses] } },
        _count: { _all: true },
        _sum: { balance: true },
      }),
    ]);
    return { byStatus, overdue };
  }

}

export const obligationRepository = new ObligationRepository();
