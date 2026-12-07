import type { ObligationStatus, PaymentStatus, Prisma } from '@/generated/prisma/client';
import { BaseRepository } from '@/infra/prisma';
import { orderByOf, type SortOrder } from '@/common/utils/sorting';
import type { PAYMENT_SORT_FIELDS } from './payment.schema';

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

/** Payment (+ allocations), banks, and the sums behind the finance KPIs. */
export class PaymentRepository extends BaseRepository {
  list(
    organizationId: bigint,
    f: { status?: PaymentStatus; q?: string; sort: PaymentSortField; order: SortOrder; limit: number; offset: number },
  ) {
    const where: Prisma.PaymentWhereInput = {
      organization_id: organizationId,
      ...this.notDeleted,
      ...(f.status ? { status: f.status } : {}),
      ...(f.q
        ? {
            OR: [
              { code: { contains: f.q, mode: 'insensitive' } },
              { receipt_no: { contains: f.q, mode: 'insensitive' } },
              { company: { name: { contains: f.q, mode: 'insensitive' } } },
            ],
          }
        : {}),
    };
    return Promise.all([
      this.db.payment.findMany({
        where,
        include: paymentInclude,
        orderBy: orderByOf(SORT_COLUMNS, f.sort, f.order),
        take: f.limit,
        skip: f.offset,
      }),
      this.db.payment.count({ where }),
    ]);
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

  create(data: Prisma.PaymentUncheckedCreateInput, obligationId: bigint, createdBy: bigint) {
    return this.db.payment.create({
      data: { ...data, allocations: { create: [{ obligation_id: obligationId, amount: data.amount, created_by: createdBy }] } },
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

  async summary(organizationId: bigint) {
    const [byStatus, outstanding] = await Promise.all([
      this.db.payment.groupBy({
        by: ['status'],
        where: { organization_id: organizationId, ...this.notDeleted },
        _sum: { amount: true },
        _count: { _all: true },
      }),
      this.db.obligation.aggregate({
        where: { organization_id: organizationId, ...this.notDeleted, status: { in: OUTSTANDING } },
        _sum: { balance: true },
        _count: { _all: true },
      }),
    ]);
    const of = (s: PaymentStatus) => byStatus.find((r) => r.status === s);
    return {
      waiting: { amount: of('PENDING_VERIFY')?._sum.amount ?? 0n, count: of('PENDING_VERIFY')?._count._all ?? 0 },
      received: { amount: of('VERIFIED')?._sum.amount ?? 0n, count: of('VERIFIED')?._count._all ?? 0 },
      outstanding: { amount: outstanding._sum.balance ?? 0n, count: outstanding._count._all },
    };
  }

}

export const paymentRepository = new PaymentRepository();
