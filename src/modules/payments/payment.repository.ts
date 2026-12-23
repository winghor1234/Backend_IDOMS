import type { ObligationStatus, Prisma } from '@/generated/prisma/client';
import type { DataScope } from '@/common/access/data-scope';
import { obligationScope, paymentScope } from '@/common/access/scope-where';
import { AUDIT_ENTITY } from '@/common/audit';
import { BaseRepository } from '@/infra/prisma';
import { orderByOf, type SortOrder } from '@/common/utils/sorting';
import { PAYABLE } from '@/modules/obligations/obligation.rules';
import { monthRange } from './payment.rules';
import type { PAYMENT_SORT_FIELDS, PaymentFilters } from './payment.schema';

const paymentInclude = {
  company: { select: { id: true, name: true, tin: true } },
  bank: { select: { code: true, name: true } },
  allocations: {
    select: {
      amount: true,
      obligation: {
        select: {
          id: true,
          code: true,
          status: true,
          amount: true,
          waived_total: true,
          paid_total: true,
          balance: true,
          due_date: true,
          period_start: true,
          period_end: true,
          obligation_type: { select: { name: true } },
          project: { select: { id: true, code: true, name: true } },
        },
      },
    },
  },
} satisfies Prisma.PaymentInclude;

export type PaymentRow = Prisma.PaymentGetPayload<{ include: typeof paymentInclude }>;

type PaymentSortField = (typeof PAYMENT_SORT_FIELDS)[number];

const SORT_COLUMNS: Record<PaymentSortField, (o: SortOrder) => Prisma.PaymentOrderByWithRelationInput> = {
  created_at: (o) => ({ created_at: o }),
  paid_date: (o) => ({ paid_date: o }),
  verified_at: (o) => ({ verified_at: o }),
  amount: (o) => ({ amount: o }),
  code: (o) => ({ code: o }),
  company_name: (o) => ({ company: { name: o } }),
};

/** Obligation statuses that still owe money and are not with finance — "ຍັງຄ້າງຊຳລະ". */
const OUTSTANDING: ObligationStatus[] = ['NOTIFIED', 'COLLECTING', 'ESCALATED', 'OBJECTION'];

type ListPage = { sort: PaymentSortField; order: SortOrder; limit: number; offset: number };

/** Payment (+ allocations), banks, and the sums behind the finance pages. */
export class PaymentRepository extends BaseRepository {
  /** Every filter but the status (the tabs count across statuses). */
  private whereOf(organizationId: bigint, scope: DataScope, f: Omit<PaymentFilters, 'status'>): Prisma.PaymentWhereInput {
    const month = f.verified_month ? monthRange(f.verified_month) : null;
    return {
      organization_id: organizationId,
      ...this.notDeleted,
      ...paymentScope(scope),
      ...(f.channel ? { channel: f.channel } : {}),
      ...(f.bank ? { bank: { code: f.bank } } : {}),
      ...(month ? { verified_at: { gte: month.from, lt: month.to } } : {}),
      ...(f.q
        ? {
            OR: [
              { code: { contains: f.q, mode: 'insensitive' } },
              { receipt_no: { contains: f.q, mode: 'insensitive' } },
              { bank_reference: { contains: f.q, mode: 'insensitive' } },
              { company: { name: { contains: f.q, mode: 'insensitive' } } },
              { allocations: { some: { obligation: { code: { contains: f.q, mode: 'insensitive' } } } } },
            ],
          }
        : {}),
    };
  }

  async list(organizationId: bigint, scope: DataScope, f: PaymentFilters, page: ListPage) {
    const base = this.whereOf(organizationId, scope, f);
    const where = { ...base, ...(f.status ? { status: f.status } : {}) };
    const [rows, sum, byStatus] = await Promise.all([
      this.db.payment.findMany({
        where,
        include: paymentInclude,
        orderBy: orderByOf(SORT_COLUMNS, page.sort, page.order),
        take: page.limit,
        skip: page.offset,
      }),
      this.db.payment.aggregate({ where, _sum: { amount: true }, _count: { _all: true } }),
      this.db.payment.groupBy({ by: ['status'], where: base, _count: { _all: true } }),
    ]);
    return {
      rows,
      total: sum._count._all,
      amount: sum._sum.amount ?? 0n,
      counts: byStatus.map((r) => ({ status: r.status, count: r._count._all })),
    };
  }

  findInOrg(organizationId: bigint, id: bigint) {
    return this.db.payment.findFirst({
      where: { id, organization_id: organizationId, ...this.notDeleted },
      include: paymentInclude,
    });
  }

  /** The payment of this obligation still waiting for finance, if any. */
  findPendingFor(obligationId: bigint) {
    return this.db.payment.findFirst({
      where: { status: 'PENDING_VERIFY', ...this.notDeleted, allocations: { some: { obligation_id: obligationId } } },
      select: { id: true, code: true },
    });
  }

  /** A live payment that already used this bank reference (rejected ones do not count). */
  findByReference(organizationId: bigint, reference: string, exclude?: bigint) {
    return this.db.payment.findFirst({
      where: {
        organization_id: organizationId,
        ...this.notDeleted,
        bank_reference: { equals: reference, mode: 'insensitive' },
        status: { not: 'REJECTED' },
        ...(exclude ? { id: { not: exclude } } : {}),
      },
      select: { id: true, code: true, company: { select: { name: true } } },
    });
  }

  /** Obligations a payment may be recorded on: payable, a balance, nothing waiting for a decision. */
  async payable(organizationId: bigint, scope: DataScope, q: string | undefined, limit = 50) {
    const waiting = await this.db.approvalRequest.findMany({
      where: { organization_id: organizationId, entity_type: 'obligation', status: 'PENDING' },
      select: { entity_id: true },
    });
    return this.db.obligation.findMany({
      where: {
        organization_id: organizationId,
        ...this.notDeleted,
        ...obligationScope(scope),
        status: { in: [...PAYABLE] },
        balance: { gt: 0 },
        id: { notIn: waiting.map((w) => w.entity_id) },
        ...(q
          ? {
              OR: [
                { code: { contains: q, mode: 'insensitive' } },
                { project: { company: { name: { contains: q, mode: 'insensitive' } } } },
              ],
            }
          : {}),
      },
      orderBy: { due_date: 'asc' },
      take: limit,
      select: {
        id: true,
        code: true,
        amount: true,
        balance: true,
        paid_total: true,
        due_date: true,
        period_start: true,
        period_end: true,
        project_id: true,
        obligation_type: { select: { name: true } },
        project: { select: { company: { select: { name: true } } } },
      },
    });
  }

  /** A payment and how its amount splits over the obligations it pays. */
  create(data: Prisma.PaymentUncheckedCreateInput, allocations: { obligationId: bigint; amount: bigint }[], createdBy: bigint) {
    return this.db.payment.create({
      data: {
        ...data,
        allocations: {
          create: allocations.map((a) => ({ obligation_id: a.obligationId, amount: a.amount, created_by: createdBy })),
        },
      },
    });
  }

  update(id: bigint, data: Prisma.PaymentUncheckedUpdateInput) {
    return this.db.payment.update({ where: { id }, data: { ...data, version: { increment: 1 } } });
  }

  /** Banks are a small per-org catalogue keyed by code; created on first use. */
  bankId(organizationId: bigint, code: string) {
    return this.db.bank
      .upsert({
        where: { organization_id_code: { organization_id: organizationId, code } },
        update: {},
        create: { organization_id: organizationId, code, name: code.replace('_', ' ') },
        select: { id: true },
      })
      .then((b) => b.id);
  }

  async totals(organizationId: bigint, scope: DataScope, monthStart: Date) {
    const org = { organization_id: organizationId, ...this.notDeleted };
    const live = { ...org, ...paymentScope(scope) };
    const [waiting, received, receivedMonth, outstanding] = await Promise.all([
      this.db.payment.aggregate({ where: { ...live, status: 'PENDING_VERIFY' }, _sum: { amount: true }, _count: { _all: true } }),
      this.db.payment.aggregate({ where: { ...live, status: 'VERIFIED' }, _sum: { amount: true }, _count: { _all: true } }),
      this.db.payment.aggregate({
        where: { ...live, status: 'VERIFIED', verified_at: { gte: monthStart } },
        _sum: { amount: true },
        _count: { _all: true },
      }),
      this.db.obligation.aggregate({
        where: { ...org, ...obligationScope(scope), status: { in: OUTSTANDING } },
        _sum: { balance: true },
        _count: { _all: true },
      }),
    ]);
    const money = (a: { _sum: { amount?: bigint | null; balance?: bigint | null }; _count: { _all: number } }) => ({
      amount: a._sum.amount ?? a._sum.balance ?? 0n,
      count: a._count._all,
    });
    return { waiting: money(waiting), received: money(received), receivedMonth: money(receivedMonth), outstanding: money(outstanding) };
  }

  /** Payments that can show in the monthly bars since `from` (verified or still waiting). */
  monthRows(organizationId: bigint, scope: DataScope, from: Date) {
    return this.db.payment.findMany({
      where: {
        organization_id: organizationId,
        ...this.notDeleted,
        ...paymentScope(scope),
        OR: [
          { status: 'VERIFIED', verified_at: { gte: from } },
          { status: 'PENDING_VERIFY', created_at: { gte: from } },
        ],
      },
      select: { amount: true, status: true, created_at: true, verified_at: true },
    });
  }

  /** Open balances with their due date, for "ອາຍຸຍອດຄ້າງ". */
  openBalances(organizationId: bigint, scope: DataScope) {
    return this.db.obligation.findMany({
      where: { organization_id: organizationId, ...this.notDeleted, ...obligationScope(scope), status: { in: OUTSTANDING }, balance: { gt: 0 } },
      select: { balance: true, due_date: true },
    });
  }

  /** The payment's audit rows, oldest first — its history card. */
  auditOf(organizationId: bigint, id: bigint) {
    return this.db.auditLog.findMany({
      where: { organization_id: organizationId, entity_type: AUDIT_ENTITY.PAYMENT, entity_id: id.toString() },
      orderBy: { created_at: 'asc' },
      take: 50,
      select: { action: true, changes: true, actor_name: true, created_at: true },
    });
  }
}

export const paymentRepository = new PaymentRepository();
