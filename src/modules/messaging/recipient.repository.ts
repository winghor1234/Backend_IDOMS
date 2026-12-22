import type { ObligationStatus, Prisma } from '@/generated/prisma/client';
import type { DataScope } from '@/common/access/data-scope';
import { companyScope, obligationScope } from '@/common/access/scope-where';
import { BaseRepository } from '@/infra/prisma';

/** The company and its primary contact ("ຜູ້ຕິດຕໍ່ຫຼັກ") — who a message goes to. */
export const companyContactSelect = {
  id: true,
  name: true,
  phone: true,
  email: true,
  contacts: {
    where: { deleted_at: null },
    orderBy: [{ is_primary: 'desc' }, { id: 'asc' }],
    take: 1,
    select: { id: true, full_name: true, phone: true, email: true },
  },
} satisfies Prisma.CompanySelect;

const obligationSelect = {
  id: true,
  code: true,
  balance: true,
  due_date: true,
  project: { select: { company: { select: companyContactSelect } } },
} satisfies Prisma.ObligationSelect;

export type CompanyContactRow = Prisma.CompanyGetPayload<{ select: typeof companyContactSelect }>;
export type OpenObligationRow = Prisma.ObligationGetPayload<{ select: typeof obligationSelect }>;

const has = (q: string) => ({ contains: q, mode: 'insensitive' as const });

/** Businesses that receive messages: they have a project that is in use. */
const activeCompany = (organizationId: bigint, q?: string): Prisma.CompanyWhereInput => ({
  organization_id: organizationId,
  deleted_at: null,
  projects: { some: { deleted_at: null, status: { in: ['ACTIVE', 'SUSPENDED'] } } },
  ...(q ? { OR: [{ name: has(q) }, { tin: has(q) }] } : {}),
});

export class RecipientRepository extends BaseRepository {
  companies(organizationId: bigint, scope: DataScope, f: { ids?: bigint[]; q?: string; take?: number }) {
    return this.db.company.findMany({
      where: { ...activeCompany(organizationId, f.q), ...companyScope(scope), ...(f.ids ? { id: { in: f.ids } } : {}) },
      select: companyContactSelect,
      orderBy: { name: 'asc' },
      ...(f.take ? { take: f.take } : {}),
    });
  }

  countCompanies(organizationId: bigint) {
    return this.db.company.count({ where: activeCompany(organizationId) });
  }

  /** Open obligations (notice out, money owed) due in [from, to) — or before `to` when `from` is missing. */
  openObligations(
    organizationId: bigint,
    scope: DataScope,
    statuses: readonly ObligationStatus[],
    due: { from?: Date; to?: Date },
    companyIds?: bigint[],
  ) {
    return this.db.obligation.findMany({
      where: {
        organization_id: organizationId,
        AND: [obligationScope(scope)],
        deleted_at: null,
        status: { in: [...statuses] },
        balance: { gt: 0n },
        due_date: { ...(due.from ? { gte: due.from } : {}), ...(due.to ? { lt: due.to } : {}) },
        ...(companyIds ? { project: { company_id: { in: companyIds } } } : {}),
      },
      select: obligationSelect,
      orderBy: [{ due_date: 'asc' }, { id: 'asc' }],
    });
  }

  /** "ບັນທຶກໃສ່ໂປຣໄຟລ໌ໜ່ວຍທຸລະກິດນຳ": the primary contact's phone / email, or the company's own. */
  async saveAddress(organizationId: bigint, companyId: bigint, field: 'phone' | 'email', address: string): Promise<void> {
    const company = await this.db.company.findFirst({
      where: { id: companyId, organization_id: organizationId, deleted_at: null },
      select: companyContactSelect,
    });
    if (!company) return;
    const contact = company.contacts[0];
    if (contact) await this.db.companyContact.update({ where: { id: contact.id }, data: { [field]: address } });
    else await this.db.company.update({ where: { id: companyId }, data: { [field]: address } });
  }
}

export const recipientRepository = new RecipientRepository();
