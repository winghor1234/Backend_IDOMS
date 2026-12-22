import type { Frequency, ObligationStatus, Prisma, Sector } from '@/generated/prisma/client';
import type { DataScope } from '@/common/access/data-scope';
import { obligationScope } from '@/common/access/scope-where';
import { AUDIT_ENTITY } from '@/common/audit';
import { BaseRepository } from '@/infra/prisma';

/** Obligations that count in a period: issued (notified onwards), not cancelled. */
export const ISSUED: ObligationStatus[] = ['NOTIFIED', 'COLLECTING', 'ESCALATED', 'OBJECTION', 'VERIFYING', 'CLOSED'];

export const periodInclude = { plan: true } satisfies Prisma.PaymentPeriodInclude;
export type PeriodRow = Prisma.PaymentPeriodGetPayload<{ include: typeof periodInclude }>;

const obligationSelect = {
  id: true,
  code: true,
  status: true,
  amount: true,
  paid_total: true,
  balance: true,
  due_date: true,
  period_start: true,
  obligation_type: { select: { frequency: true } },
  project: { select: { name: true, sector: true, company: { select: { name: true } } } },
  objections: {
    where: { status: { in: ['PENDING', 'APPROVED', 'REJECTED', 'RETURNED'] } },
    orderBy: { created_at: 'desc' },
    select: { id: true, type: true, status: true, new_due_date: true },
  },
} satisfies Prisma.ObligationSelect;
export type CoveredRow = Prisma.ObligationGetPayload<{ select: typeof obligationSelect }>;

export interface PeriodFilter {
  q?: string;
  year?: number;
  frequency?: Frequency;
}

/** Plans (ກຳນົດງວດ) and their cycles (ງວດ). Plans are soft-deleted; cycles go with them. */
export class PeriodRepository extends BaseRepository {
  listPeriods(organizationId: bigint, f: PeriodFilter) {
    return this.db.paymentPeriod.findMany({
      where: {
        organization_id: organizationId,
        plan: {
          ...this.notDeleted,
          ...(f.year ? { fiscal_year: f.year } : {}),
          ...(f.frequency ? { frequency: f.frequency } : {}),
        },
        ...(f.q
          ? { OR: [{ name: { contains: f.q, mode: 'insensitive' } }, { code: { contains: f.q, mode: 'insensitive' } }] }
          : {}),
      },
      include: periodInclude,
      orderBy: [{ due_date: 'desc' }, { id: 'desc' }],
    });
  }

  periodsDueBetween(organizationId: bigint, from: Date, to: Date) {
    return this.db.paymentPeriod.findMany({
      where: { organization_id: organizationId, due_date: { gte: from, lte: to }, plan: this.notDeleted },
      include: periodInclude,
      orderBy: { due_date: 'asc' },
    });
  }

  findPeriod(organizationId: bigint, id: bigint) {
    return this.db.paymentPeriod.findFirst({ where: { id, organization_id: organizationId, plan: this.notDeleted }, include: periodInclude });
  }

  findPlan(organizationId: bigint, id: bigint) {
    return this.db.periodPlan.findFirst({ where: { id, organization_id: organizationId, ...this.notDeleted } });
  }

  activePlansOf(organizationId: bigint, fiscalYear: number, exceptId?: bigint) {
    return this.db.periodPlan.findMany({
      where: {
        organization_id: organizationId,
        fiscal_year: fiscalYear,
        status: 'ACTIVE',
        ...this.notDeleted,
        ...(exceptId ? { id: { not: exceptId } } : {}),
      },
    });
  }

  createPlan(data: Prisma.PeriodPlanUncheckedCreateInput) {
    return this.db.periodPlan.create({ data });
  }

  updatePlan(id: bigint, data: Prisma.PeriodPlanUncheckedUpdateInput) {
    return this.db.periodPlan.update({ where: { id }, data });
  }

  createPeriods(rows: Prisma.PaymentPeriodCreateManyInput[]) {
    return this.db.paymentPeriod.createMany({ data: rows });
  }

  deletePeriodsOf(planId: bigint) {
    return this.db.paymentPeriod.deleteMany({ where: { plan_id: planId } });
  }

  periodsOf(planId: bigint) {
    return this.db.paymentPeriod.findMany({ where: { plan_id: planId }, orderBy: { period_start: 'asc' } });
  }

  setPeriodDue(id: bigint, due: Date) {
    return this.db.paymentPeriod.update({ where: { id }, data: { due_date: due } });
  }

  closePeriod(id: bigint, userId: bigint) {
    return this.db.paymentPeriod.updateMany({ where: { id, closed_at: null }, data: { closed_at: new Date(), closed_by: userId } });
  }

  /** Issued obligations of these sectors and cycle whose period starts between two days. */
  covered(organizationId: bigint, scope: DataScope, f: { frequency: Frequency; sectors: Sector[]; from: Date; to: Date }) {
    return this.db.obligation.findMany({
      where: {
        organization_id: organizationId,
        AND: [obligationScope(scope)],
        ...this.notDeleted,
        status: { in: ISSUED },
        period_start: { gte: f.from, lte: f.to },
        obligation_type: { frequency: f.frequency },
        project: { sector: { in: f.sectors } },
      },
      select: obligationSelect,
      orderBy: [{ due_date: 'asc' }, { id: 'asc' }],
    });
  }

  obligationsDueBetween(organizationId: bigint, scope: DataScope, from: Date, to: Date) {
    return this.db.obligation.findMany({
      where: { organization_id: organizationId, ...obligationScope(scope), ...this.notDeleted, status: { in: ISSUED }, due_date: { gte: from, lte: to } },
      select: { id: true, code: true, status: true, balance: true, due_date: true, project: { select: { company: { select: { name: true } } } } },
      orderBy: { due_date: 'asc' },
    });
  }

  /** The active cycle that sets the due date of an obligation of this sector, cycle and start. */
  activeCycleFor(organizationId: bigint, sector: Sector, frequency: Frequency, start: Date) {
    return this.db.paymentPeriod.findFirst({
      where: {
        organization_id: organizationId,
        period_start: start,
        plan: { status: 'ACTIVE', frequency, sectors: { has: sector }, ...this.notDeleted },
      },
      select: { id: true, code: true, name: true, due_date: true },
    });
  }

  log(organizationId: bigint, periodId: bigint, planId: bigint, limit = 50) {
    return this.db.auditLog.findMany({
      where: {
        organization_id: organizationId,
        OR: [
          { entity_type: AUDIT_ENTITY.PAYMENT_PERIOD, entity_id: periodId.toString() },
          { entity_type: AUDIT_ENTITY.PERIOD_PLAN, entity_id: planId.toString() },
        ],
      },
      orderBy: { created_at: 'desc' },
      take: limit,
      select: { id: true, action: true, entity_type: true, changes: true, actor_name: true, created_at: true },
    });
  }
}

export const periodRepository = new PeriodRepository();
