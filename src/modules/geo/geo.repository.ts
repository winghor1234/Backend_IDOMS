import type { GeoLevel, Prisma } from '@/generated/prisma/client';
import { BaseRepository } from '@/infra/prisma';
import { PLACE_COLUMN } from '@/modules/geo/geo.rules';

/** Parent and grandparent names — enough to build any area's province/district/village path. */
export const geoInclude = {
  parent: { select: { id: true, name_lo: true, level: true, parent: { select: { id: true, name_lo: true, level: true } } } },
  _count: { select: { children: true } },
} satisfies Prisma.GeoAreaInclude;

export type GeoRow = Prisma.GeoAreaGetPayload<{ include: typeof geoInclude }>;

export interface GeoListFilter {
  level: GeoLevel;
  parent_id?: bigint;
  q?: string;
  is_active?: boolean;
}

/** Live projects / companies per area id of one level. */
export interface UsageCounts {
  projects: Map<string, number>;
  companies: Map<string, number>;
  branches: Map<string, number>;
}

const toMap = (rows: Array<Record<string, unknown> & { _count: { _all: number } }>, column: string) =>
  new Map(rows.map((r) => [String(r[column]), r._count._all]));

/** ແຂວງ / ເມືອງ / ບ້ານ. Rows are hard-deleted (only when nothing refers to them). */
export class GeoRepository extends BaseRepository {
  private where(organizationId: bigint, f: GeoListFilter): Prisma.GeoAreaWhereInput {
    return {
      organization_id: organizationId,
      level: f.level,
      ...(f.parent_id !== undefined ? { parent_id: f.parent_id } : {}),
      ...(f.is_active !== undefined ? { is_active: f.is_active } : {}),
      ...(f.q
        ? {
            OR: [
              { name_lo: { contains: f.q, mode: 'insensitive' } },
              { name_en: { contains: f.q, mode: 'insensitive' } },
              { code: { contains: f.q, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
  }

  /** `page` omitted = every match (used when the list filters on usage, computed in memory). */
  list(organizationId: bigint, f: GeoListFilter, page?: { limit: number; offset: number }) {
    const where = this.where(organizationId, f);
    return Promise.all([
      this.db.geoArea.findMany({
        where,
        include: geoInclude,
        orderBy: [{ code: 'asc' }],
        ...(page ? { take: page.limit, skip: page.offset } : {}),
      }),
      this.db.geoArea.count({ where }),
    ]);
  }

  options(organizationId: bigint, level: GeoLevel, parentId: bigint | undefined) {
    return this.db.geoArea.findMany({
      where: { organization_id: organizationId, level, is_active: true, ...(parentId !== undefined ? { parent_id: parentId } : {}) },
      select: { id: true, parent_id: true, code: true, name_lo: true, name_en: true },
      orderBy: [{ code: 'asc' }],
    });
  }

  findInOrg(organizationId: bigint, id: bigint) {
    return this.db.geoArea.findFirst({ where: { id, organization_id: organizationId }, include: geoInclude });
  }

  /** Several areas by id, for validating a chosen place. */
  findManyInOrg(organizationId: bigint, ids: bigint[]) {
    return this.db.geoArea.findMany({
      where: { organization_id: organizationId, id: { in: ids } },
      select: { id: true, level: true, parent_id: true, name_lo: true, is_active: true },
    });
  }

  children(organizationId: bigint, parentId: bigint) {
    return this.db.geoArea.findMany({
      where: { organization_id: organizationId, parent_id: parentId },
      include: geoInclude,
      orderBy: [{ code: 'asc' }],
    });
  }

  /** Per level: how many areas, and how many of them are active. */
  countByLevel(organizationId: bigint) {
    return this.db.geoArea.groupBy({
      by: ['level', 'is_active'],
      where: { organization_id: organizationId },
      _count: { _all: true },
    });
  }

  /** Codes of the areas directly under a parent (provinces when parentId is null). */
  async childCodes(organizationId: bigint, level: GeoLevel, parentId: bigint | null): Promise<string[]> {
    const rows = await this.db.geoArea.findMany({
      where: { organization_id: organizationId, level, parent_id: parentId },
      select: { code: true },
    });
    return rows.map((r) => r.code);
  }

  /** Every code of the organization starting with a prefix — codes are unique across levels. */
  async codesStartingWith(organizationId: bigint, prefix: string): Promise<Set<string>> {
    const rows = await this.db.geoArea.findMany({
      where: { organization_id: organizationId, code: { startsWith: prefix } },
      select: { code: true },
    });
    return new Set(rows.map((r) => r.code));
  }

  findByCode(organizationId: bigint, code: string) {
    return this.db.geoArea.findFirst({ where: { organization_id: organizationId, code }, select: { id: true } });
  }

  /** Same Lao name under the same parent. Done in code: the unique index ignores NULL parents (provinces). */
  findByName(organizationId: bigint, level: GeoLevel, parentId: bigint | null, nameLo: string) {
    return this.db.geoArea.findFirst({
      where: { organization_id: organizationId, level, parent_id: parentId, name_lo: nameLo },
      select: { id: true },
    });
  }

  create(data: Prisma.GeoAreaUncheckedCreateInput) {
    return this.db.geoArea.create({ data });
  }

  update(id: bigint, data: Prisma.GeoAreaUncheckedUpdateInput) {
    return this.db.geoArea.update({ where: { id }, data });
  }

  delete(id: bigint) {
    return this.db.geoArea.delete({ where: { id } });
  }

  /** Live projects, companies and branches linked to the given areas (all of one level). */
  async usage(organizationId: bigint, level: GeoLevel, ids: bigint[]): Promise<UsageCounts> {
    const column = PLACE_COLUMN[level];
    const where = { organization_id: organizationId, deleted_at: null, [column]: { in: ids } };
    const [projects, companies, branches] = await Promise.all([
      this.db.project.groupBy({ by: [column], where, _count: { _all: true } }),
      this.db.company.groupBy({ by: [column], where, _count: { _all: true } }),
      // Branches are hard-deleted: no `deleted_at`.
      this.db.branch.groupBy({ by: [column], where: { organization_id: organizationId, [column]: { in: ids } }, _count: { _all: true } }),
    ]);
    return { projects: toMap(projects, column), companies: toMap(companies, column), branches: toMap(branches, column) };
  }

  /**
   * The text columns of projects / companies are display labels of their linked area. After a
   * rename, refresh them so lists, reports and filters show the new name.
   */
  async relabel(organizationId: bigint, level: GeoLevel, id: bigint, nameLo: string): Promise<void> {
    const column = PLACE_COLUMN[level];
    const text = column.replace('_id', '') as 'province' | 'district' | 'village';
    const where = { organization_id: organizationId, [column]: id };
    await this.db.project.updateMany({ where, data: { [text]: nameLo } });
    await this.db.company.updateMany({ where, data: { [text]: nameLo } });
    await this.db.branch.updateMany({ where, data: { [text]: nameLo } });
  }
}

export const geoRepository = new GeoRepository();
