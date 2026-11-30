import type { AuditLog, Prisma } from '@/generated/prisma/client';
import { AuditAction, AuditSeverity } from '@/generated/prisma/client';
import { BaseRepository } from '@/infra/prisma';

/** Everything the list, the tiles and the facets filter on — resolved, not raw query. */
export interface ActivityFilters {
  organizationId: bigint;
  q?: string;
  action?: AuditAction[];
  severity?: AuditSeverity[];
  entityType?: string[];
  entityId?: string;
  actorIds?: bigint[];
  /** "Everything else that happened in this sign-in" — the detail pane's CTA. */
  sessionId?: bigint;
  /** "What did NAFRI support do inside my org" — the highest-anxiety question here. */
  staffOnly?: boolean;
  /** Already clamped to the caller's branch scope by the service. */
  branchIn?: bigint | { in: bigint[] };
  /**
   * Widen `branchIn` to also match org-level rows (`branch_id IS NULL`).
   *
   * Set when the caller is branch-scoped and did NOT ask for a specific branch. An
   * org-level change — a role edited, a setting flipped, a product renamed — belongs
   * to no branch, so `branch_id IN (…)` alone drops every one of them and a scoped
   * member sees an empty page. Never set when a branch was explicitly requested:
   * "show me Branch 2" means Branch 2, not Branch 2 plus everything unbranched.
   */
  includeOrgLevel?: boolean;
  dateFrom?: Date;
  dateTo?: Date;
}

/** A decoded keyset cursor: the (created_at, id) of the last row on the previous page. */
export interface ActivityCursor {
  createdAt: Date;
  id: bigint;
}

/**
 * The shared `where`. Pure and exported so the filter matrix is unit-testable, and so
 * the list, the stats and the facets provably filter on the same thing — tiles that
 * count a different population than the list they sit above are worse than no tiles.
 */
export function buildActivityWhere(f: ActivityFilters): Prisma.AuditLogWhereInput {
  const hasRange = Boolean(f.dateFrom || f.dateTo);
  // The org-level widening has to be an OR, and `q` below already owns the top-level
  // `OR` key — so it goes under `AND` rather than clobbering the free-text search.
  const branchWhere: Prisma.AuditLogWhereInput =
    f.branchIn === undefined
      ? {}
      : f.includeOrgLevel
        ? { AND: [{ OR: [{ branch_id: f.branchIn }, { branch_id: null }] }] }
        : { branch_id: f.branchIn };
  return {
    organization_id: f.organizationId,
    // No `deleted_at` filter — `audit_log` is append-only and has no such column.
    ...(f.action ? { action: { in: f.action } } : {}),
    ...(f.severity ? { severity: { in: f.severity } } : {}),
    ...(f.entityType ? { entity_type: { in: f.entityType } } : {}),
    ...(f.entityId ? { entity_id: f.entityId } : {}),
    ...(f.actorIds ? { actor_user_id: { in: f.actorIds } } : {}),
    ...(f.sessionId !== undefined ? { session_id: f.sessionId } : {}),
    // Only ever narrows TO staff rows. `staff_only=false` is the same request as no
    // filter, so it must not become `is_staff_action: false` and hide nothing useful.
    ...(f.staffOnly ? { is_staff_action: true } : {}),
    ...branchWhere,
    ...(hasRange
      ? {
          created_at: {
            ...(f.dateFrom ? { gte: f.dateFrom } : {}),
            ...(f.dateTo ? { lte: f.dateTo } : {}),
          },
        }
      : {}),
    ...(f.q
      ? {
          OR: [
            { entity_label: { contains: f.q, mode: 'insensitive' } },
            { actor_name: { contains: f.q, mode: 'insensitive' } },
            { actor_email: { contains: f.q, mode: 'insensitive' } },
            { entity_type: { contains: f.q, mode: 'insensitive' } },
          ],
        }
      : {}),
  };
}

/**
 * Keyset predicate for "strictly older than the last row I showed".
 *
 * Expressed as an OR pair because `created_at` is not unique — two changes saved in the
 * same millisecond are common (one save, three fields, three rows), and paging on the
 * timestamp alone would either skip or repeat them. The id breaks the tie.
 */
function afterCursor(cursor: ActivityCursor): Prisma.AuditLogWhereInput {
  return {
    OR: [{ created_at: { lt: cursor.createdAt } }, { created_at: cursor.createdAt, id: { lt: cursor.id } }],
  };
}

export class ActivityRepository extends BaseRepository {
  /** One page, newest first. Asks for `limit + 1` to learn `has_more` without a count. */
  async page(filters: ActivityFilters, limit: number, cursor?: ActivityCursor): Promise<AuditLog[]> {
    return this.db.auditLog.findMany({
      where: cursor ? { AND: [buildActivityWhere(filters), afterCursor(cursor)] } : buildActivityWhere(filters),
      orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
      take: limit + 1,
    });
  }

  count(filters: ActivityFilters): Promise<number> {
    return this.db.auditLog.count({ where: buildActivityWhere(filters) });
  }

  findById(organizationId: bigint, id: bigint): Promise<AuditLog | null> {
    return this.db.auditLog.findFirst({ where: { id, organization_id: organizationId } });
  }

  /** The other rows written by the same request — "what else changed in that save". */
  findByRequestId(organizationId: bigint, requestId: string, excludeId: bigint): Promise<AuditLog[]> {
    return this.db.auditLog.findMany({
      where: { organization_id: organizationId, request_id: requestId, id: { not: excludeId } },
      orderBy: { id: 'asc' },
      take: 20,
    });
  }

  /**
   * Every change to one record, newest first — the per-record History drawer.
   *
   * Takes the same `ActivityFilters` as the list (narrowed to one entity by the
   * service) so the drawer and its total provably filter on one `where` — including
   * the branch-scope widening, which a hand-rolled `where` here used to miss.
   */
  history(filters: ActivityFilters, limit: number): Promise<AuditLog[]> {
    return this.db.auditLog.findMany({
      where: buildActivityWhere(filters),
      orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
      take: limit,
    });
  }

  // ── Tiles ─────────────────────────────────────────────────────────────────────
  countSince(filters: ActivityFilters, since: Date): Promise<number> {
    return this.db.auditLog.count({
      where: { AND: [buildActivityWhere(filters), { created_at: { gte: since } }] },
    });
  }

  countWhere(filters: ActivityFilters, extra: Prisma.AuditLogWhereInput): Promise<number> {
    return this.db.auditLog.count({ where: { AND: [buildActivityWhere(filters), extra] } });
  }

  /** Distinct actors under the current filters, since `since`. */
  async distinctActors(filters: ActivityFilters, since: Date): Promise<number> {
    const rows = await this.db.auditLog.findMany({
      where: { AND: [buildActivityWhere(filters), { created_at: { gte: since } }, { actor_user_id: { not: null } }] },
      distinct: ['actor_user_id'],
      select: { actor_user_id: true },
    });
    return rows.length;
  }

  // ── Facets ────────────────────────────────────────────────────────────────────
  facetActions(filters: ActivityFilters) {
    return this.db.auditLog.groupBy({
      by: ['action'],
      where: buildActivityWhere(filters),
      _count: { _all: true },
    });
  }

  facetEntityTypes(filters: ActivityFilters) {
    return this.db.auditLog.groupBy({
      by: ['entity_type'],
      where: buildActivityWhere(filters),
      _count: { _all: true },
      orderBy: { _count: { entity_type: 'desc' } },
      take: 40,
    });
  }

  /**
   * Actor facets carry the snapshotted name, so the filter can show "Somchai P." for an
   * actor whose user row has since been deleted — the whole point of the snapshot.
   */
  facetActors(filters: ActivityFilters) {
    return this.db.auditLog.groupBy({
      by: ['actor_user_id', 'actor_name', 'actor_email'],
      where: { AND: [buildActivityWhere(filters), { actor_user_id: { not: null } }] },
      _count: { _all: true },
      orderBy: { _count: { actor_user_id: 'desc' } },
      take: 40,
    });
  }

  /** Served by `@@index([organization_id, severity, created_at])`. */
  facetSeverities(filters: ActivityFilters) {
    return this.db.auditLog.groupBy({
      by: ['severity'],
      where: buildActivityWhere(filters),
      _count: { _all: true },
    });
  }

  facetBranches(filters: ActivityFilters) {
    return this.db.auditLog.groupBy({
      by: ['branch_id'],
      where: { AND: [buildActivityWhere(filters), { branch_id: { not: null } }] },
      _count: { _all: true },
      orderBy: { _count: { branch_id: 'desc' } },
      take: 40,
    });
  }

  /**
   * Branch names for the branch facet, resolved in one query. Deliberately NOT filtered on
   * `deleted_at`: the facet labels audit rows that already happened, and a trashed branch's
   * history does not stop existing when the branch does.
   */
  /**
   * The sign-in a row belongs to, for the detail pane only.
   *
   * `Session.id` is a GLOBAL bigint, not org-scoped, so the org has to be verified before
   * anything is returned — otherwise a guessed id would leak one org's sign-in metadata
   * into another's activity log. Nothing beyond `login_method` and `created_at` is
   * selected: the rest of a session row is none of this endpoint's business.
   */
  async sessionSummary(
    organizationId: bigint,
    sessionId: bigint,
  ): Promise<{ loginMethod: string | null; startedAt: Date; eventCount: number } | null> {
    const session = await this.db.session.findUnique({
      where: { id: sessionId },
      select: { login_method: true, created_at: true, organization_id: true },
    });
    if (!session || session.organization_id !== organizationId) return null;
    const eventCount = await this.db.auditLog.count({
      where: { organization_id: organizationId, session_id: sessionId },
    });
    return { loginMethod: session.login_method, startedAt: session.created_at, eventCount };
  }

  /** There are no branches in this system, so no audit row resolves to a branch name. */
  async branchNames(_ids: readonly bigint[]): Promise<Map<string, string>> {
    return new Map();
  }
}

export const activityRepository = new ActivityRepository();
