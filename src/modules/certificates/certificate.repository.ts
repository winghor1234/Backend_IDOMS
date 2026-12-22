import type { CertificateStatus, Prisma } from '@/generated/prisma/client';
import type { DataScope } from '@/common/access/data-scope';
import { certificateScope, obligationScope } from '@/common/access/scope-where';
import { BaseRepository } from '@/infra/prisma';
import { orderByOf, type SortOrder } from '@/common/utils/sorting';
import type { CERTIFICATE_SORT_FIELDS } from './certificate.schema';

const company = { select: { id: true, name: true, tin: true } } as const;

const certificateInclude = {
  project: { select: { id: true, code: true, name: true, company } },
  obligation: { select: { id: true, code: true, obligation_type: { select: { name: true } } } },
} satisfies Prisma.CertificateInclude;

const readySelect = {
  id: true,
  code: true,
  paid_total: true,
  closed_at: true,
  obligation_type: { select: { name: true } },
  project: { select: { id: true, code: true, name: true, company } },
  allocations: {
    where: { payment: { status: 'VERIFIED' } },
    select: { payment: { select: { id: true, receipt_no: true } } },
    orderBy: { id: 'asc' },
  },
} satisfies Prisma.ObligationSelect;

export type CertificateRow = Prisma.CertificateGetPayload<{ include: typeof certificateInclude }>;
export type ReadyRow = Prisma.ObligationGetPayload<{ select: typeof readySelect }>;

type CertificateSortField = (typeof CERTIFICATE_SORT_FIELDS)[number];
type Page = { limit: number; offset: number };

const SORT_COLUMNS: Record<CertificateSortField, (o: SortOrder) => Prisma.CertificateOrderByWithRelationInput> = {
  created_at: (o) => ({ created_at: o }),
  signed_at: (o) => ({ signed_at: o }),
  amount: (o) => ({ amount: o }),
  code: (o) => ({ code: o }),
  company_name: (o) => ({ project: { company: { name: o } } }),
};

const has = (q: string) => ({ contains: q, mode: 'insensitive' as const });
const companyMatch = (q: string): Prisma.CompanyWhereInput => ({ OR: [{ name: has(q) }, { tin: has(q) }] });

/** CLOSED obligations with no valid certificate ("ພ້ອມອອກໃບຢັ້ງຢືນ"); a revoked one frees the obligation. */
const readyWhere = (organizationId: bigint, scope: DataScope, q?: string): Prisma.ObligationWhereInput => ({
  organization_id: organizationId,
  ...obligationScope(scope),
  deleted_at: null,
  status: 'CLOSED',
  certificates: { none: { status: 'ISSUED' } },
  ...(q ? { OR: [{ code: has(q) }, { project: { company: companyMatch(q) } }] } : {}),
});

const listWhere = (
  organizationId: bigint,
  scope: DataScope,
  f: { status?: CertificateStatus; q?: string },
): Prisma.CertificateWhereInput => ({
  organization_id: organizationId,
  ...certificateScope(scope),
  ...(f.status ? { status: f.status } : {}),
  ...(f.q
    ? {
        OR: [
          { code: has(f.q) },
          { verify_code: has(f.q) },
          { obligation: { code: has(f.q) } },
          { project: { company: companyMatch(f.q) } },
        ],
      }
    : {}),
});

export class CertificateRepository extends BaseRepository {
  list(
    organizationId: bigint,
    scope: DataScope,
    f: { status?: CertificateStatus; q?: string; sort: CertificateSortField; order: SortOrder } & Page,
  ) {
    const where = listWhere(organizationId, scope, f);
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

  /** Public lookup by the QR token or the printed code. */
  findByKey(key: string) {
    return this.db.certificate.findFirst({
      where: { OR: [{ verify_token: key }, { verify_code: key }] },
      include: certificateInclude,
    });
  }

  findIssuedFor(obligationId: bigint) {
    return this.db.certificate.findFirst({
      where: { obligation_id: obligationId, status: 'ISSUED' },
      select: { id: true, code: true },
    });
  }

  ready(organizationId: bigint, scope: DataScope, q: string | undefined, page: Page) {
    const where = readyWhere(organizationId, scope, q);
    return Promise.all([
      this.db.obligation.findMany({
        where,
        orderBy: [{ closed_at: 'asc' }, { id: 'asc' }],
        take: page.limit,
        skip: page.offset,
        select: readySelect,
      }),
      this.db.obligation.count({ where }),
    ]);
  }

  async summary(organizationId: bigint, scope: DataScope) {
    const [ready, byStatus] = await Promise.all([
      this.db.obligation.count({ where: readyWhere(organizationId, scope) }),
      this.db.certificate.groupBy({
        by: ['status'],
        where: { organization_id: organizationId, ...certificateScope(scope) },
        _count: { _all: true },
      }),
    ]);
    const of = (s: CertificateStatus) => byStatus.find((r) => r.status === s)?._count._all ?? 0;
    return { ready, issued: of('ISSUED'), revoked: of('REVOKED') };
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
        allocations: readySelect.allocations,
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
