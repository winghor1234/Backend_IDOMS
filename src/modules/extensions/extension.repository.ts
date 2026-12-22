import type { Prisma } from '@/generated/prisma/client';
import type { DataScope } from '@/common/access/data-scope';
import { objectionScope, obligationScope } from '@/common/access/scope-where';
import { BaseRepository } from '@/infra/prisma';
import { EXTENSION_TYPES, OBJECTABLE } from '@/modules/obligations/obligation.rules';
import type { ExtensionFilters } from '@/modules/extensions/extension.schema';
import { statusesOf } from '@/modules/extensions/extension.rules';

const OPTIONS_LIMIT = 50;

const rowInclude = {
  obligation: {
    select: {
      id: true,
      code: true,
      balance: true,
      due_date: true,
      status: true,
      obligation_type: { select: { name: true } },
      project: { select: { id: true, code: true, name: true, company: { select: { name: true } } } },
    },
  },
} satisfies Prisma.ObjectionInclude;

const detailInclude = {
  ...rowInclude,
  documents: { where: { deleted_at: null }, orderBy: { id: 'asc' } },
} satisfies Prisma.ObjectionInclude;

/** `objection` rows of the extension kind (EXTENSION / INSTALLMENT / DEFERRAL). */
export class ExtensionRepository extends BaseRepository {
  private where(organizationId: bigint, scope: DataScope, f: ExtensionFilters, withStatus = true): Prisma.ObjectionWhereInput {
    return {
      organization_id: organizationId,
      ...objectionScope(scope),
      type: f.type ?? { in: [...EXTENSION_TYPES] },
      ...(withStatus && f.status ? { status: { in: statusesOf(f.status) } } : {}),
      ...(f.q
        ? {
            OR: [
              { code: { contains: f.q, mode: 'insensitive' } },
              { obligation: { code: { contains: f.q, mode: 'insensitive' } } },
              { obligation: { project: { company: { name: { contains: f.q, mode: 'insensitive' } } } } },
            ],
          }
        : {}),
    };
  }

  list(organizationId: bigint, scope: DataScope, f: ExtensionFilters, page: { limit: number; offset: number }) {
    const where = this.where(organizationId, scope, f);
    return Promise.all([
      this.db.objection.findMany({ where, include: rowInclude, orderBy: { id: 'desc' }, take: page.limit, skip: page.offset }),
      this.db.objection.count({ where }),
    ]);
  }

  /** Rows per status for the tab counts — the search and type apply, the tab does not. */
  countByStatus(organizationId: bigint, scope: DataScope, f: ExtensionFilters) {
    return this.db.objection.groupBy({ by: ['status'], where: this.where(organizationId, scope, f, false), _count: { _all: true } });
  }

  find(organizationId: bigint, id: bigint) {
    return this.db.objection.findFirst({
      where: { id, organization_id: organizationId, type: { in: [...EXTENSION_TYPES] } },
      include: detailInclude,
    });
  }

  /** Obligations a request can be filed on: the notice is out and money is owed. */
  options(organizationId: bigint, scope: DataScope, q?: string) {
    return this.db.obligation.findMany({
      where: {
        organization_id: organizationId,
        ...obligationScope(scope),
        deleted_at: null,
        status: { in: [...OBJECTABLE] },
        balance: { gt: 0n },
        ...(q
          ? {
              OR: [
                { code: { contains: q, mode: 'insensitive' } },
                { project: { company: { name: { contains: q, mode: 'insensitive' } } } },
              ],
            }
          : {}),
      },
      select: { id: true, code: true, balance: true, due_date: true, project: { select: { company: { select: { name: true } } } } },
      orderBy: { due_date: 'asc' },
      take: OPTIONS_LIMIT,
    });
  }
}

export type ExtensionRow = Awaited<ReturnType<ExtensionRepository['list']>>[0][number];
export type ExtensionDetailRow = NonNullable<Awaited<ReturnType<ExtensionRepository['find']>>>;

export const extensionRepository = new ExtensionRepository();