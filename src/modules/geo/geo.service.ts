import type { GeoLevel } from '@/generated/prisma/client';
import { AuditAction } from '@/generated/prisma/client';
import { AUDIT_ENTITY, recordAudit } from '@/common/audit';
import { BadRequestError, GeoConflictError, GeoInUseError, NotFoundError } from '@/common/errors';
import { isUniqueViolation } from '@/common/errors/trashed-conflict';
import { paginate, type Paginated } from '@/common/utils/pagination';
import { withTransaction } from '@/infra/prisma';
import { type GeoRepository, type GeoRow, geoRepository, type UsageCounts } from '@/modules/geo/geo.repository';
import {
  CODE_PREFIX,
  fullName,
  type GeoUsage,
  isInUse,
  movesUsedArea,
  nextCode,
  PARENT_LEVEL,
  placeChainError,
  type PlaceIds,
} from '@/modules/geo/geo.rules';
import { actorNames } from '@/common/people/actor-name.repository';
import type { CreateGeoInput, GeoCheckQuery, GeoOptionsQuery, ListGeoQuery, UpdateGeoInput } from '@/modules/geo/geo.schema';
import type { GeoAreaDetail, GeoAreaView, GeoCheck, GeoOption, GeoSummary, GeoTrailItem } from '@/modules/geo/geo.types';

/** Ancestors province-first. */
function trailOf(row: GeoRow): GeoTrailItem[] {
  const out: GeoTrailItem[] = [];
  const grand = row.parent?.parent;
  if (grand) out.push({ id: grand.id, level: grand.level, name_lo: grand.name_lo });
  if (row.parent) out.push({ id: row.parent.id, level: row.parent.level, name_lo: row.parent.name_lo });
  return out;
}

const pathOf = (row: GeoRow): string[] => [...trailOf(row).map((t) => t.name_lo), row.name_lo];

function usageOf(row: GeoRow, counts: UsageCounts): GeoUsage {
  const key = row.id.toString();
  return {
    projects: counts.projects.get(key) ?? 0,
    companies: counts.companies.get(key) ?? 0,
    branches: counts.branches.get(key) ?? 0,
    children: row._count.children,
  };
}

function toView(row: GeoRow, counts: UsageCounts): GeoAreaView {
  const usage = usageOf(row, counts);
  return {
    id: row.id,
    level: row.level,
    code: row.code,
    name_lo: row.name_lo,
    name_en: row.name_en,
    is_active: row.is_active,
    parent_id: row.parent_id,
    parent_name: row.parent?.name_lo ?? null,
    full_name: fullName(pathOf(row)),
    usage,
    in_use: isInUse(usage),
    updated_at: row.updated_at.toISOString(),
  };
}

/** What a project / company sends for its place: ids from the pickers, plus a free village name. */
export interface PlaceInput {
  province_id?: bigint | null;
  district_id?: bigint | null;
  village_id?: bigint | null;
  /** Used only when no village is picked (the list does not have every village yet). */
  village?: string | null;
}

/** Ids plus the Lao names stored next to them as display labels. */
export interface ResolvedPlace extends PlaceIds {
  province: string | null;
  district: string | null;
  village: string | null;
}

/** The place columns of a project / company row. */
export const placeOf = (row: ResolvedPlace): ResolvedPlace => ({
  province_id: row.province_id,
  district_id: row.district_id,
  village_id: row.village_id,
  province: row.province,
  district: row.district,
  village: row.village,
});

/** A form input minus its place fields (those go through `placePatch`). */
export function withoutPlace<T extends PlaceInput>(input: T): Omit<T, keyof PlaceInput> {
  const { province_id: _p, district_id: _d, village_id: _v, village: _t, ...rest } = input;
  return rest;
}

/** ພູມສາດ — the shared province / district / village list. Editing is admin-only (`geo.manage`). */
export class GeoService {
  constructor(
    private readonly repo: GeoRepository = geoRepository,
    /** Seam for tests: they pass a runner that calls back without a database. */
    private readonly transaction: typeof withTransaction = withTransaction,
    private readonly people: Pick<typeof actorNames, 'lookup'> = actorNames,
  ) {}

  /** Views of rows that are all of one level, with their usage. */
  private async views(organizationId: bigint, rows: GeoRow[]): Promise<GeoAreaView[]> {
    if (!rows.length) return [];
    const level = rows[0]!.level;
    const counts = await this.repo.usage(
      organizationId,
      level,
      rows.map((r) => r.id),
    );
    return rows.map((r) => toView(r, counts));
  }

  async list(organizationId: bigint, query: ListGeoQuery): Promise<Paginated<GeoAreaView>> {
    const filter = {
      level: query.level,
      parent_id: query.parent_id,
      q: query.q,
      is_active: query.status ? query.status === 'active' : undefined,
    };
    if (!query.use) {
      const [rows, total] = await this.repo.list(organizationId, filter, query);
      return paginate(await this.views(organizationId, rows), total, query);
    }
    // Usage is derived, not a column: filter the whole level in memory, then page.
    const [rows] = await this.repo.list(organizationId, filter);
    const wanted = query.use === 'used';
    const views = (await this.views(organizationId, rows)).filter((v) => v.in_use === wanted);
    return paginate(views.slice(query.offset, query.offset + query.limit), views.length, query);
  }

  async summary(organizationId: bigint): Promise<GeoSummary> {
    const groups = await this.repo.countByLevel(organizationId);
    const levels: GeoSummary['levels'] = {
      PROVINCE: { total: 0, active: 0 },
      DISTRICT: { total: 0, active: 0 },
      VILLAGE: { total: 0, active: 0 },
    };
    let inactive = 0;
    for (const g of groups) {
      levels[g.level].total += g._count._all;
      if (g.is_active) levels[g.level].active += g._count._all;
      else inactive += g._count._all;
    }
    return { levels, inactive };
  }

  options(organizationId: bigint, query: GeoOptionsQuery): Promise<GeoOption[]> {
    return this.repo.options(organizationId, query.level, query.parent_id);
  }

  async get(organizationId: bigint, id: bigint): Promise<GeoAreaDetail> {
    const row = await this.require(organizationId, id);
    const [[view], children, who] = await Promise.all([
      this.views(organizationId, [row]),
      this.repo.children(organizationId, id).then((kids) => this.views(organizationId, kids)),
      this.people.lookup([row.updated_by]),
    ]);
    return { ...view!, updated_by_name: who(row.updated_by)?.name ?? null, trail: trailOf(row), children };
  }

  /** Same rules as the save-time check, answered as flags for the form. */
  async check(organizationId: bigint, q: GeoCheckQuery): Promise<GeoCheck> {
    const other = (hit: { id: bigint } | null) => Boolean(hit && hit.id !== q.exclude_id);
    const [byCode, byName] = await Promise.all([
      q.code ? this.repo.findByCode(organizationId, q.code.toUpperCase()) : null,
      q.name_lo ? this.repo.findByName(organizationId, q.level, q.parent_id ?? null, q.name_lo) : null,
    ]);
    return { code_taken: other(byCode), name_taken: other(byName) };
  }

  /**
   * The code a new area under this parent gets (GET /geo/areas/next-code, and create when no code
   * is sent). Two admins adding at the same moment: the second save gets the usual 409 code clash.
   */
  async nextCode(organizationId: bigint, level: GeoLevel, parentId: bigint | null): Promise<string> {
    const [parent, siblings, taken] = await Promise.all([
      parentId === null ? null : this.repo.findInOrg(organizationId, parentId),
      this.repo.childCodes(organizationId, level, parentId),
      this.repo.codesStartingWith(organizationId, CODE_PREFIX[level]),
    ]);
    return nextCode(level, parent?.code ?? null, siblings, taken);
  }

  async create(organizationId: bigint, userId: bigint, input: CreateGeoInput): Promise<GeoAreaDetail> {
    const parentId = input.level === 'PROVINCE' ? null : (input.parent_id ?? null);
    await this.assertParent(organizationId, input.level, parentId);
    const code = input.code ?? (await this.nextCode(organizationId, input.level, parentId));
    await this.assertUnique(organizationId, input.level, parentId, code, input.name_lo);
    const row = await this.saveUnique(organizationId, input.level, parentId, code, input.name_lo, () =>
      this.repo.create({
        organization_id: organizationId,
        level: input.level,
        parent_id: parentId,
        code,
        name_lo: input.name_lo,
        name_en: input.name_en,
        is_active: input.is_active ?? true,
        created_by: userId,
        updated_by: userId,
      }),
    );
    recordAudit({
      action: AuditAction.CREATE,
      entityType: AUDIT_ENTITY.GEO_AREA,
      entityId: row.id,
      entityLabel: row.name_lo,
      after: { level: row.level, code: row.code, name_lo: row.name_lo, name_en: row.name_en, parent_id: parentId },
    });
    return this.get(organizationId, row.id);
  }

  /** A rename also refreshes the place labels of the projects / companies linked to the area. */
  async update(organizationId: bigint, userId: bigint, id: bigint, input: UpdateGeoInput): Promise<GeoAreaDetail> {
    const row = await this.require(organizationId, id);
    const [current] = await this.views(organizationId, [row]);
    if (movesUsedArea(row, input, current!.usage)) {
      throw new GeoInUseError('This area is used by projects, companies or branches; it cannot move to another parent', {
        reason: 'locked',
        field: 'parent_id',
        ...current!.usage,
      });
    }
    const parentId = input.parent_id ?? row.parent_id;
    if (input.parent_id !== undefined) await this.assertParent(organizationId, row.level, parentId);
    const code = input.code ?? row.code;
    const nameLo = input.name_lo ?? row.name_lo;
    await this.assertUnique(organizationId, row.level, parentId, code, nameLo, id);
    await this.saveUnique(
      organizationId,
      row.level,
      parentId,
      code,
      nameLo,
      () =>
        this.transaction(async (tx) => {
          const repo = this.repo.withDb(tx);
          await repo.update(id, { ...input, updated_by: userId });
          if (nameLo !== row.name_lo) await repo.relabel(organizationId, row.level, id, nameLo);
        }),
      id,
    );
    recordAudit({
      action: AuditAction.UPDATE,
      entityType: AUDIT_ENTITY.GEO_AREA,
      entityId: id,
      entityLabel: nameLo,
      before: Object.fromEntries(Object.keys(input).map((k) => [k, row[k as keyof typeof row]])),
      after: input as Record<string, unknown>,
    });
    return this.get(organizationId, id);
  }

  /** Only an unused area is deleted; anything referred to must be deactivated instead. */
  async remove(organizationId: bigint, id: bigint): Promise<void> {
    const row = await this.require(organizationId, id);
    const [view] = await this.views(organizationId, [row]);
    if (view!.in_use) {
      throw new GeoInUseError('This area is in use; deactivate it instead of deleting', { reason: 'delete', ...view!.usage });
    }
    await this.repo.delete(id);
    recordAudit({
      action: AuditAction.DELETE,
      entityType: AUDIT_ENTITY.GEO_AREA,
      entityId: id,
      entityLabel: row.name_lo,
      before: { level: row.level, code: row.code, name_lo: row.name_lo, name_en: row.name_en },
    });
  }

  /**
   * Checks a place chosen on a project / company form and returns the ids with their names.
   * Each area must exist in the organization, have the right level and sit under the one above.
   * A deactivated area is refused unless the record already had it (`keep`), so old data saves.
   */
  async resolvePlace(organizationId: bigint, input: PlaceInput, keep: Partial<PlaceIds> = {}): Promise<ResolvedPlace> {
    const ids: PlaceIds = {
      province_id: input.province_id ?? null,
      district_id: input.district_id ?? null,
      village_id: input.village_id ?? null,
    };
    const chain = placeChainError(ids);
    if (chain) throw new BadRequestError(`Invalid place: ${chain.replaceAll('_', ' ')}`);

    const wanted = [ids.province_id, ids.district_id, ids.village_id].filter((v): v is bigint => v !== null);
    const found = new Map((await this.repo.findManyInOrg(organizationId, wanted)).map((a) => [a.id.toString(), a]));
    const pick = (id: bigint | null, level: GeoLevel, parentId: bigint | null, kept: bigint | null | undefined) => {
      if (id === null) return null;
      const a = found.get(id.toString());
      if (!a || a.level !== level) throw new BadRequestError(`Unknown ${level.toLowerCase()}`);
      if (a.parent_id !== parentId) throw new BadRequestError(`The ${level.toLowerCase()} is not inside the chosen area above it`);
      if (!a.is_active && a.id !== kept) throw new BadRequestError(`The ${level.toLowerCase()} "${a.name_lo}" is no longer in use`);
      return a.name_lo;
    };
    const province = pick(ids.province_id, 'PROVINCE', null, keep.province_id);
    const district = pick(ids.district_id, 'DISTRICT', ids.province_id, keep.district_id);
    const village = pick(ids.village_id, 'VILLAGE', ids.district_id, keep.village_id) ?? (ids.district_id ? (input.village ?? null) : null);
    return { ...ids, province, district, village };
  }

  /**
   * The place columns to write for a create / patch. Nothing sent = nothing changes; otherwise
   * omitted fields keep the record's current value and the whole place is re-checked.
   */
  async placePatch(organizationId: bigint, input: PlaceInput, current?: ResolvedPlace): Promise<Partial<ResolvedPlace>> {
    const keys = ['province_id', 'district_id', 'village_id', 'village'] as const;
    if (keys.every((k) => input[k] === undefined)) return {};
    const merged: PlaceInput = Object.fromEntries(keys.map((k) => [k, input[k] !== undefined ? input[k] : (current?.[k] ?? null)]));
    return this.resolvePlace(organizationId, merged, current);
  }

  private async require(organizationId: bigint, id: bigint): Promise<GeoRow> {
    const row = await this.repo.findInOrg(organizationId, id);
    if (!row) throw new NotFoundError('Area not found');
    return row;
  }

  /** A district hangs under a province, a village under a district — of this organization. */
  private async assertParent(organizationId: bigint, level: GeoLevel, parentId: bigint | null): Promise<void> {
    const need = PARENT_LEVEL[level];
    if (!need) {
      if (parentId !== null) throw new BadRequestError('A province has no parent');
      return;
    }
    const parent = parentId === null ? null : await this.repo.findInOrg(organizationId, parentId);
    if (!parent || parent.level !== need) throw new BadRequestError(`The parent must be a ${need.toLowerCase()}`);
  }

  private async assertUnique(
    organizationId: bigint,
    level: GeoLevel,
    parentId: bigint | null,
    code: string,
    nameLo: string,
    selfId?: bigint,
  ): Promise<void> {
    const byCode = await this.repo.findByCode(organizationId, code);
    if (byCode && byCode.id !== selfId) {
      throw new GeoConflictError('This code is already used', { field: 'code', existing_id: byCode.id.toString() });
    }
    const byName = await this.repo.findByName(organizationId, level, parentId, nameLo);
    if (byName && byName.id !== selfId) {
      throw new GeoConflictError('This name already exists in the same area', { field: 'name_lo', existing_id: byName.id.toString() });
    }
  }

  /** Two admins saving the same code at once: the loser gets the same 409 as the pre-check. */
  private async saveUnique<T>(
    organizationId: bigint,
    level: GeoLevel,
    parentId: bigint | null,
    code: string,
    nameLo: string,
    write: () => Promise<T>,
    selfId?: bigint,
  ): Promise<T> {
    try {
      return await write();
    } catch (err) {
      if (isUniqueViolation(err)) await this.assertUnique(organizationId, level, parentId, code, nameLo, selfId);
      throw err;
    }
  }
}

export const geoService = new GeoService();
