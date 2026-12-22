import type { Prisma } from '@/generated/prisma/client';
import type { DataScope } from '@/common/access/data-scope';
import { companyScope } from '@/common/access/scope-where';
import { BaseRepository } from '@/infra/prisma';

const liveContacts = { where: { deleted_at: null }, orderBy: [{ is_primary: 'desc' }, { id: 'asc' }] } satisfies Prisma.Company$contactsArgs;
const liveProjects = {
  where: { deleted_at: null },
  orderBy: { id: 'asc' },
  select: { id: true, code: true, name: true, sector: true, status: true, province: true },
} satisfies Prisma.Company$projectsArgs;

const branchName = { select: { id: true, name: true } } satisfies Prisma.Company$branchArgs;

export const companyInclude = {
  contacts: liveContacts,
  branch: branchName,
  _count: { select: { projects: { where: { deleted_at: null } } } },
} satisfies Prisma.CompanyInclude;

export const companyDetailInclude = {
  contacts: liveContacts,
  branch: branchName,
  projects: liveProjects,
  _count: { select: { projects: { where: { deleted_at: null } } } },
} satisfies Prisma.CompanyInclude;

export type CompanyRow = Prisma.CompanyGetPayload<{ include: typeof companyInclude }>;
export type CompanyDetailRow = Prisma.CompanyGetPayload<{ include: typeof companyDetailInclude }>;

/** Company is soft-deleted; every read excludes trashed rows. */
export class CompanyRepository extends BaseRepository {
  list(organizationId: bigint, opts: { scope: DataScope; q?: string; limit: number; offset: number }) {
    const where: Prisma.CompanyWhereInput = {
      organization_id: organizationId,
      ...this.notDeleted,
      ...companyScope(opts.scope),
      ...(opts.q
        ? {
            OR: [
              { name: { contains: opts.q, mode: 'insensitive' } },
              { name_en: { contains: opts.q, mode: 'insensitive' } },
              { tin: { contains: opts.q, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
    return Promise.all([
      this.db.company.findMany({ where, include: companyInclude, orderBy: { name: 'asc' }, take: opts.limit, skip: opts.offset }),
      this.db.company.count({ where }),
    ]);
  }

  findInOrg(organizationId: bigint, id: bigint) {
    return this.db.company.findFirst({ where: { id, organization_id: organizationId, ...this.notDeleted }, include: companyDetailInclude });
  }

  /** TIN is unique per org INCLUDING trashed rows (the DB unique index has no deleted_at). */
  findByTin(organizationId: bigint, tin: string) {
    return this.db.company.findFirst({ where: { organization_id: organizationId, tin }, include: { branch: { select: { name: true } } } });
  }

  /**
   * Candidate duplicates: same TIN, or a name that contains / is contained in the query
   * (the prototype's rule), or trigram-similar. `similarity()` needs pg_trgm, which the schema
   * enables. Lao script is matched by the substring rule; trigrams help Latin names.
   */
  async findDuplicateIds(organizationId: bigint, name: string | undefined, tin: string | undefined): Promise<bigint[]> {
    const n = name?.trim() || null;
    const t = tin?.trim() || null;
    const rows = await this.db.$queryRaw<Array<{ id: bigint }>>`
      SELECT id FROM company
      WHERE organization_id = ${organizationId}
        AND deleted_at IS NULL
        AND (
          (${t}::text IS NOT NULL AND tin = ${t})
          OR (${n}::text IS NOT NULL AND (
                name ILIKE '%' || ${n} || '%'
             OR ${n} ILIKE '%' || name || '%'
             OR COALESCE(name_en, '') ILIKE '%' || ${n} || '%'
             OR similarity(name, ${n}) > 0.4
          ))
        )
      ORDER BY (tin = ${t}) DESC NULLS LAST, similarity(name, COALESCE(${n}, '')) DESC
      LIMIT 10`;
    return rows.map((r) => r.id);
  }

  findManyDetailed(organizationId: bigint, ids: bigint[]) {
    return this.db.company.findMany({ where: { organization_id: organizationId, id: { in: ids } }, include: companyDetailInclude });
  }

  create(data: Prisma.CompanyUncheckedCreateInput) {
    return this.db.company.create({ data });
  }

  update(id: bigint, data: Prisma.CompanyUncheckedUpdateInput) {
    return this.db.company.update({ where: { id }, data });
  }

  findPrimaryContact(companyId: bigint) {
    return this.db.companyContact.findFirst({ where: { company_id: companyId, is_primary: true, deleted_at: null } });
  }

  createContact(data: Prisma.CompanyContactUncheckedCreateInput) {
    return this.db.companyContact.create({ data });
  }

  updateContact(id: bigint, data: Prisma.CompanyContactUncheckedUpdateInput) {
    return this.db.companyContact.update({ where: { id }, data });
  }
}

export const companyRepository = new CompanyRepository();
