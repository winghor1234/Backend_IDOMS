import type { ObligationStatus, Prisma, Sector } from '@/generated/prisma/client';
import type { DataScope } from '@/common/access/data-scope';
import { obligationScope } from '@/common/access/scope-where';
import { BaseRepository } from '@/infra/prisma';
import { orderByOf, type SortOrder } from '@/common/utils/sorting';
import type { OBLIGATION_SORT_FIELDS } from './obligation.schema';

/** The company's primary contact — who tracking calls (section 3). */
const primaryContact = {
  where: { is_primary: true, deleted_at: null },
  take: 1,
  select: { full_name: true, phone: true },
} satisfies Prisma.Company$contactsArgs;

const listInclude = {
  project: {
    select: {
      id: true,
      code: true,
      name: true,
      sector: true,
      province: true,
      company: { select: { id: true, name: true, tin: true, contacts: primaryContact } },
    },
  },
  obligation_type: { select: { id: true, code: true, name: true, frequency: true } },
} satisfies Prisma.ObligationInclude;

const detailInclude = {
  ...listInclude,
  history: { orderBy: { created_at: 'desc' } },
  collection: { orderBy: { contacted_at: 'desc' } },
  documents: { where: { deleted_at: null }, orderBy: { id: 'asc' } },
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

/** Which obligations a list / summary / export covers. */
export interface ObligationWhere {
  /** Branch data scope (`common/access/data-scope.ts`). */
  scope: DataScope;
  q?: string;
  statuses?: readonly ObligationStatus[];
  project_id?: bigint;
  province?: string;
  sector?: Sector;
  obligation_type_id?: bigint;
  dueFrom?: Date;
  dueTo?: Date;
  ids?: bigint[];
  /** Past due and still owing (`OPEN` statuses): due_date before `overdueBefore`. */
  overdueBefore?: Date;
  openStatuses?: readonly ObligationStatus[];
}

export interface ObligationListFilter extends ObligationWhere {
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
/** What creating the next cycle of a schedule needs (generator + prepayment). */
const CYCLE_SCHEDULE = {
  id: true,
  organization_id: true,
  project_id: true,
  obligation_type_id: true,
  frequency: true,
  amount: true,
  due_day: true,
  start_date: true,
  end_date: true,
  last_generated_to: true,
  calc_params: true,
  obligation_type: { select: { default_due_day: true } },
  project: {
    select: {
      status: true,
      sector: true,
      end_date: true,
      company: { select: { name: true } },
      licenses: { where: { deleted_at: null }, select: { type: true, issued_date: true, expiry_date: true } },
    },
  },
} satisfies Prisma.ObligationScheduleSelect;

export type CycleSchedule = Prisma.ObligationScheduleGetPayload<{ select: typeof CYCLE_SCHEDULE }>;

export class ObligationRepository extends BaseRepository {
  private whereOf(organizationId: bigint, f: ObligationWhere): Prisma.ObligationWhereInput {
    const due = f.dueFrom || f.dueTo ? { ...(f.dueFrom ? { gte: f.dueFrom } : {}), ...(f.dueTo ? { lte: f.dueTo } : {}) } : undefined;
    return {
      organization_id: organizationId,
      ...this.notDeleted,
      ...(f.ids ? { id: { in: f.ids } } : {}),
      ...(f.statuses ? { status: { in: [...f.statuses] } } : {}),
      ...(f.project_id ? { project_id: f.project_id } : {}),
      ...(f.obligation_type_id ? { obligation_type_id: f.obligation_type_id } : {}),
      ...(f.province || f.sector
        ? { project: { ...(f.province ? { province: f.province } : {}), ...(f.sector ? { sector: f.sector } : {}) } }
        : {}),
      ...(due ? { due_date: due } : {}),
      AND: [
        obligationScope(f.scope),
        ...(f.overdueBefore ? [{ due_date: { lt: f.overdueBefore } }, { status: { in: [...(f.openStatuses ?? [])] } }] : []),
      ],
      ...(f.q
        ? {
            OR: [
              { code: { contains: f.q, mode: 'insensitive' } },
              { project: { name: { contains: f.q, mode: 'insensitive' } } },
              { project: { code: { contains: f.q, mode: 'insensitive' } } },
              { project: { company: { name: { contains: f.q, mode: 'insensitive' } } } },
              { project: { company: { tin: { contains: f.q } } } },
            ],
          }
        : {}),
    };
  }

  list(organizationId: bigint, f: ObligationListFilter) {
    const where = this.whereOf(organizationId, f);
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

  /** Count per status (the stage tabs) and the amount of the rows `f` matches (the found total). */
  async summary(organizationId: bigint, f: ObligationWhere, tabs: ObligationWhere) {
    const [byStatus, found] = await Promise.all([
      this.db.obligation.groupBy({ by: ['status'], where: this.whereOf(organizationId, tabs), _count: { _all: true } }),
      this.db.obligation.aggregate({ where: this.whereOf(organizationId, f), _count: { _all: true }, _sum: { amount: true } }),
    ]);
    return { byStatus, found };
  }

  /** What every open obligation of the organization still owes. */
  async balanceOf(organizationId: bigint, scope: DataScope, statuses: readonly ObligationStatus[]): Promise<bigint> {
    const r = await this.db.obligation.aggregate({
      where: { organization_id: organizationId, ...this.notDeleted, ...obligationScope(scope), status: { in: [...statuses] } },
      _sum: { balance: true },
    });
    return r._sum.balance ?? 0n;
  }

  /** Outstanding balance per project, over the given open statuses. */
  balanceByProject(organizationId: bigint, projectIds: readonly bigint[], open: readonly ObligationStatus[]) {
    return this.db.obligation.groupBy({
      by: ['project_id'],
      where: { organization_id: organizationId, project_id: { in: [...projectIds] }, status: { in: [...open] }, deleted_at: null },
      _sum: { balance: true },
    });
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

  addDocuments(rows: Prisma.ObligationDocumentCreateManyInput[]) {
    return this.db.obligationDocument.createMany({ data: rows });
  }

  findDocument(obligationId: bigint, docId: bigint) {
    return this.db.obligationDocument.findFirst({ where: { id: docId, obligation_id: obligationId, deleted_at: null } });
  }

  removeDocument(docId: bigint) {
    return this.db.obligationDocument.update({ where: { id: docId }, data: { deleted_at: new Date() } });
  }

  createObjection(data: Prisma.ObjectionUncheckedCreateInput) {
    return this.db.objection.create({ data });
  }

  /** An extension request still in DRAFT, with how many files it carries. */
  findDraftObjection(organizationId: bigint, id: bigint) {
    return this.db.objection.findFirst({
      where: { id, organization_id: organizationId, status: 'DRAFT' },
      include: { _count: { select: { documents: { where: { deleted_at: null } } } } },
    });
  }

  /** The request waiting for a decision, if any. */
  findPendingObjection(obligationId: bigint) {
    return this.db.objection.findFirst({ where: { obligation_id: obligationId, status: 'PENDING' }, orderBy: { id: 'desc' } });
  }

  updateObjection(id: bigint, data: Prisma.ObjectionUncheckedUpdateInput) {
    return this.db.objection.update({ where: { id }, data });
  }

  addFollowUp(data: Prisma.CollectionActionUncheckedCreateInput) {
    return this.db.collectionAction.create({ data });
  }

  /** Per obligation: how many follow-ups, and the latest one (the chase list's "last contact"). */
  async followUpTotals(obligationIds: readonly bigint[]) {
    const where = { obligation_id: { in: [...obligationIds] } };
    const [counts, latest] = await Promise.all([
      this.db.collectionAction.groupBy({ by: ['obligation_id'], where, _count: { _all: true } }),
      this.db.collectionAction.findMany({
        where,
        orderBy: [{ obligation_id: 'asc' }, { contacted_at: 'desc' }],
        distinct: ['obligation_id'],
      }),
    ]);
    return { counts, latest };
  }

  addHistory(data: Prisma.ObligationStatusHistoryUncheckedCreateInput) {
    return this.db.obligationStatusHistory.create({ data });
  }

  findProject(organizationId: bigint, id: bigint) {
    return this.db.project.findFirst({
      where: { id, organization_id: organizationId, deleted_at: null },
      select: { id: true, code: true, name: true, status: true, sector: true, company: { select: { name: true } } },
    });
  }

  /** The project's registration schedule (sections 5 + 7), if any. */
  findSchedule(projectId: bigint) {
    return this.db.obligationSchedule.findFirst({
      where: { project_id: projectId, deleted_at: null },
      orderBy: { id: 'asc' },
      select: {
        id: true,
        obligation_type_id: true,
        amount: true,
        due_day: true,
        start_date: true,
        end_date: true,
        last_generated_to: true,
        calc_params: true,
        project: {
          select: {
            end_date: true,
            licenses: { where: { deleted_at: null }, select: { type: true, issued_date: true, expiry_date: true } },
          },
        },
      },
    });
  }

  /** Save the schedule's ວັນເລີ່ມນັບງວດ: the mode in `calc_params`, the anchor day in `start_date`. */
  setCycleAnchor(scheduleId: bigint, calcParams: unknown, mode: string, anchor: Date) {
    const params = calcParams && typeof calcParams === 'object' ? (calcParams as Record<string, unknown>) : {};
    return this.db.obligationSchedule.update({
      where: { id: scheduleId },
      data: { calc_params: { ...params, cycle_anchor: mode } as Prisma.InputJsonValue, start_date: anchor },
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
        // lte: an anchored cycle ends on the day the next one starts
        last_generated_to: { not: null, lte: today },
        project: { status: 'ACTIVE', deleted_at: null },
      },
      select: CYCLE_SCHEDULE,
    });
  }

  /** Every live schedule of these projects, oldest first (the first per project = its registration schedule). */
  findCycleSchedules(projectIds: readonly bigint[]) {
    return this.db.obligationSchedule.findMany({
      where: { project_id: { in: [...projectIds] }, deleted_at: null },
      orderBy: { id: 'asc' },
      select: CYCLE_SCHEDULE,
    });
  }

  /** The project's registration schedule with what a new cycle needs (prepayment). */
  findCycleSchedule(projectId: bigint) {
    return this.db.obligationSchedule.findFirst({
      where: { project_id: projectId, deleted_at: null },
      orderBy: { id: 'asc' },
      select: CYCLE_SCHEDULE,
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
  async stats(organizationId: bigint, scope: DataScope, overdueBefore: Date, openStatuses: readonly ObligationStatus[]) {
    const base = { organization_id: organizationId, ...this.notDeleted, ...obligationScope(scope) };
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
