import type { CertificateStatus, Prisma } from '@/generated/prisma/client';
import { BaseRepository } from '@/infra/prisma';
import { orderByOf, type SortOrder } from '@/common/utils/sorting';
import type { CERTIFICATE_SORT_FIELDS } from './certificate.schema';

const certificateInclude = {
  project: { select: { id: true, code: true, name: true, company: { select: { id: true, name: true, tin: true } } } },
  obligation: { select: { id: true, code: true, obligation_type: { select: { name: true } } } },
} satisfies Prisma.CertificateInclude;

export type CertificateRow = Prisma.CertificateGetPayload<{ include: typeof certificateInclude }>;

type CertificateSortField = (typeof CERTIFICATE_SORT_FIELDS)[number];

const SORT_COLUMNS: Record<CertificateSortField, (o: SortOrder) => Prisma.CertificateOrderByWithRelationInput> = {
  created_at: (o) => ({ created_at: o }),
  signed_at: (o) => ({ signed_at: o }),
  amount: (o) => ({ amount: o }),
  code: (o) => ({ code: o }),
  company_name: (o) => ({ project: { company: { name: o } } }),
};

/** A certificate that still counts — anything but REVOKED blocks issuing another. */
const LIVE: CertificateStatus[] = ['DRAFT', 'PENDING_SIGN', 'ISSUED'];

/** CLOSED obligations with no live certificate. */
const readyWhere = (organizationId: bigint): Prisma.ObligationWhereInput => ({
  organization_id: organizationId,
  deleted_at: null,
  status: 'CLOSED',
  certificates: { none: { status: { in: LIVE } } },
});

export class CertificateRepository extends BaseRepository {
  list(
    organizationId: bigint,
    f: { status?: CertificateStatus; q?: string; sort: CertificateSortField; order: SortOrder; limit: number; offset: number },
  ) {
    const where: Prisma.CertificateWhereInput = {
      organization_id: organizationId,
      ...(f.status ? { status: f.status } : {}),
      ...(f.q
        ? {
            OR: [
              { code: { contains: f.q, mode: 'insensitive' } },
              { project: { company: { name: { contains: f.q, mode: 'insensitive' } } } },
            ],
          }
        : {}),
    };
    return Promise.all([
      this.db.certificate.findMany({
        where,
        include: certificateInclude,
        orderBy: orderByOf(SORT_COLUMNS, f.sort, f.order),
        take: f.limit,
        skip: f.offset,
      }),
      this.db.certificate.count({ where }),
    ]);
  }

  findInOrg(organizationId: bigint, id: bigint) {
    return this.db.certificate.findFirst({ where: { id, organization_id: organizationId }, include: certificateInclude });
  }

  findByToken(token: string) {
    return this.db.certificate.findUnique({ where: { verify_token: token }, include: certificateInclude });
  }

  /** Live certificate of an obligation, if any. */
  findLiveFor(obligationId: bigint) {
    return this.db.certificate.findFirst({
      where: { obligation_id: obligationId, status: { in: LIVE } },
      select: { id: true, code: true, status: true },
    });
  }

  ready(organizationId: bigint, limit: number) {
    return this.db.obligation.findMany({
      where: readyWhere(organizationId),
      orderBy: [{ closed_at: 'asc' }, { id: 'asc' }],
      take: limit,
      select: {
        id: true,
        code: true,
        amount: true,
        closed_at: true,
        obligation_type: { select: { name: true } },
        project: { select: { id: true, code: true, name: true, company: { select: { id: true, name: true } } } },
      },
    });
  }

  async summary(organizationId: bigint) {
    const [ready, byStatus] = await Promise.all([
      this.db.obligation.count({ where: readyWhere(organizationId) }),
      this.db.certificate.groupBy({ by: ['status'], where: { organization_id: organizationId }, _count: { _all: true } }),
    ]);
    const of = (s: CertificateStatus) => byStatus.find((r) => r.status === s)?._count._all ?? 0;
    return { ready, pending_sign: of('PENDING_SIGN'), issued: of('ISSUED') };
  }

  /** The obligation to certify, with what the certificate snapshots (verified receipts). */
  findObligation(organizationId: bigint, id: bigint) {
    return this.db.obligation.findFirst({
      where: { id, organization_id: organizationId, deleted_at: null },
      select: {
        id: true,
        code: true,
        status: true,
        project_id: true,
        period_start: true,
        period_end: true,
        paid_total: true,
        allocations: {
          where: { payment: { status: 'VERIFIED' } },
          select: { payment: { select: { receipt_no: true } } },
          orderBy: { id: 'asc' },
        },
      },
    });
  }

  create(data: Prisma.CertificateUncheckedCreateInput) {
    return this.db.certificate.create({ data });
  }

  update(id: bigint, data: Prisma.CertificateUncheckedUpdateInput) {
    return this.db.certificate.update({ where: { id }, data });
  }

  addHistory(data: Prisma.ObligationStatusHistoryUncheckedCreateInput) {
    return this.db.obligationStatusHistory.create({ data });
  }

}

export const certificateRepository = new CertificateRepository();
