import type { Request } from 'express';
import type { AuditLog } from '@/generated/prisma/client';
import { AuditAction, AuditSeverity } from '@/generated/prisma/client';
import { getBranchScope, resolveBranchWhere } from '@/access';
import { NotFoundError } from '@/common/errors';
import { type FieldChange, entityRoute } from '@/common/audit';
import { clientViewOf, deviceViewOf, networkViewOf } from '@/common/utils/device-view';
import { parseUserAgent } from '@/common/utils/user-agent';
import { ok, type Envelope } from '@/common/http/envelope';
import {
  type ActivityCursor,
  type ActivityFilters,
  type ActivityRepository,
  activityRepository,
} from '@/modules/system/activity/activity.repository';
import type { ActivityFiltersQuery, ListActivityQuery } from '@/modules/system/activity/activity.schema';
import type {
  ActivityDetail,
  ActivityFacets,
  ActivityItem,
  ActivityPage,
  ActivityStats,
} from '@/modules/system/activity/activity.types';

/**
 * Cursor = `<createdAt ISO>|<id>`, base64url'd so it reads as opaque and nobody is
 * tempted to hand-build one. Both halves are needed: see `afterCursor` in the repository.
 */
function encodeCursor(row: AuditLog): string {
  return Buffer.from(`${row.created_at.toISOString()}|${row.id}`).toString('base64url');
}

function decodeCursor(raw: string | undefined): ActivityCursor | undefined {
  if (!raw) return undefined;
  try {
    const [iso, id] = Buffer.from(raw, 'base64url').toString('utf8').split('|');
    if (!iso || !id || !/^\d+$/.test(id)) return undefined;
    const createdAt = new Date(iso);
    if (Number.isNaN(createdAt.getTime())) return undefined;
    return { createdAt, id: BigInt(id) };
  } catch {
    // A malformed cursor means "start from the top", not a 400 — a stale bookmark
    // should show the newest page, not an error.
    return undefined;
  }
}

function asChanges(value: unknown): FieldChange[] {
  return Array.isArray(value) ? (value as FieldChange[]) : [];
}

/**
 * The row's device class, for the list icon only.
 *
 * The stored column (written with the client hints) wins; without it, a regex over the
 * stored UA — cheap enough at 50 rows a page, and it means every row already in the
 * table gets an icon without a backfill the append-only model forbids.
 */
function deviceTypeOf(row: AuditLog): string | null {
  if (row.device_type) return row.device_type;
  if (!row.user_agent) return null;
  return parseUserAgent(row.user_agent).device_type ?? null;
}

function startOfToday(): Date {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
}

export class ActivityService {
  constructor(private readonly repo: ActivityRepository = activityRepository) {}

  /**
   * Turn the parsed query into repository filters, applying branch scope.
   *
   * Branch scope is enforced HERE rather than in the controller because every endpoint
   * in this module — list, detail, stats, facets, history — has to honour it identically.
   * A tile that counted branches the caller can't see would leak exactly the thing branch
   * scope exists to hide.
   *
   * The scope narrows which BRANCHES a caller sees; it is not a second permission check.
   * Org-level entries carry no branch, so they stay visible to anyone holding
   * `system.activity.read` — matching what `detail` already allows through.
   */
  private async filtersFor(req: Request, q: ActivityFiltersQuery, orgId: bigint): Promise<ActivityFilters> {
    const scope = await getBranchScope(req);
    const branchIn = resolveBranchWhere(q.branch_id ?? undefined, scope);

    return {
      organizationId: orgId,
      q: q.q,
      action: q.action,
      severity: q.severity,
      entityType: q.entity_type,
      entityId: q.entity_id,
      actorIds: q.mine ? [req.authContext!.user.id] : q.actor_id,
      sessionId: q.session_id ?? undefined,
      staffOnly: q.staff_only,
      // `undefined` means "no branch filter" (owner); a scoped caller always gets one.
      branchIn,
      // Widen only when the SCOPE imposed the filter. Once the caller picks a branch
      // themselves they asked for that branch, not that branch plus the org-level trail.
      includeOrgLevel: scope.allowed !== null && q.branch_id == null,
      dateFrom: q.date_from,
      dateTo: q.date_to,
    };
  }

  private toItem(row: AuditLog, branchNames: Map<string, string>): ActivityItem {
    return {
      id: row.id.toString(),
      action: row.action,
      severity: row.severity,
      actor: {
        id: row.actor_user_id?.toString() ?? null,
        type: row.actor_type,
        name: row.actor_name,
        email: row.actor_email,
        role: row.actor_role,
        is_staff: row.is_staff_action,
      },
      entity: {
        type: row.entity_type,
        id: row.entity_id,
        label: row.entity_label,
        url: entityRoute(row.entity_type, row.entity_id),
      },
      branch: {
        id: row.branch_id?.toString() ?? null,
        name: row.branch_id ? (branchNames.get(row.branch_id.toString()) ?? null) : null,
      },
      summary_key: row.summary_key,
      summary_params: (row.summary_params ?? null) as Record<string, unknown> | null,
      changes: asChanges(row.changes),
      is_reversible: row.is_reversible,
      device_type: deviceTypeOf(row),
      session_id: row.session_id?.toString() ?? null,
      created_at: row.created_at.toISOString(),
    };
  }

  /** Resolve branch names for a page of rows in one query rather than N. */
  private async branchNamesFor(rows: readonly AuditLog[]): Promise<Map<string, string>> {
    const ids = rows.map((r) => r.branch_id).filter((id): id is bigint => id !== null);
    return this.repo.branchNames(ids);
  }

  async list(req: Request, orgId: bigint, query: ListActivityQuery): Promise<Envelope<ActivityPage>> {
    const filters = await this.filtersFor(req, query, orgId);
    const cursor = decodeCursor(query.cursor);

    const [rows, total] = await Promise.all([
      this.repo.page(filters, query.limit, cursor),
      this.repo.count(filters),
    ]);

    // `page` asked for limit + 1; the extra row is the has-more signal, not content.
    const hasMore = rows.length > query.limit;
    const pageRows = hasMore ? rows.slice(0, query.limit) : rows;
    const branchNames = await this.branchNamesFor(pageRows);
    const last = pageRows.at(-1);

    return ok(
      {
        items: pageRows.map((r) => this.toItem(r, branchNames)),
        next_cursor: hasMore && last ? encodeCursor(last) : null,
        has_more: hasMore,
        total,
      },
      'Activity retrieved',
    );
  }

  async detail(req: Request, orgId: bigint, id: bigint): Promise<Envelope<ActivityDetail>> {
    const row = await this.repo.findById(orgId, id);
    if (!row) throw new NotFoundError('Activity entry not found');

    // Branch scope applies to a direct fetch too — otherwise the detail endpoint is a
    // hole straight through the filter the list carefully applies.
    const scope = await getBranchScope(req);
    if (scope.allowed !== null && row.branch_id !== null && !scope.allowed.has(row.branch_id)) {
      throw new NotFoundError('Activity entry not found');
    }

    const related = row.request_id ? await this.repo.findByRequestId(orgId, row.request_id, row.id) : [];
    const branchNames = await this.branchNamesFor([row, ...related]);
    // Two extra queries, on DETAIL only — never on the list, where they would be N per page.
    const session = row.session_id ? await this.repo.sessionSummary(orgId, row.session_id) : null;

    return ok(
      {
        ...this.toItem(row, branchNames),
        old_value: row.old_value ?? null,
        new_value: row.new_value ?? null,
        request: {
          id: row.request_id,
          method: row.http_method,
          path: row.endpoint_path,
          status_code: row.status_code,
          duration_ms: row.duration_ms,
        },
        // Stored where storing was the only option (client hints, edge geo); derived from
        // `user_agent`/`ip` for everything else, so the device and network blocks light up
        // retroactively on every row ever written — including the ones that predate the
        // columns, which an append-only table can never backfill.
        device: deviceViewOf({
          user_agent: row.user_agent,
          device_label: row.device_label,
          device_type: row.device_type,
        }),
        network: networkViewOf({
          ip: row.ip,
          country_code: row.country_code,
          region: row.region,
          city: row.city,
        }),
        client: clientViewOf(row),
        session:
          row.session_id && session
            ? {
                id: row.session_id.toString(),
                // Joined, not copied onto the audit row: `login_method` is immutable for
                // a session's life, so joining it means even rows written years ago get it.
                login_method: session.loginMethod,
                started_at: session.startedAt.toISOString(),
                is_current: req.auth?.sid === row.session_id,
                event_count: session.eventCount,
              }
            : null,
        related_in_request: related.map((r) => this.toItem(r, branchNames)),
      },
      'Activity entry retrieved',
    );
  }

  async stats(req: Request, orgId: bigint, query: ActivityFiltersQuery): Promise<Envelope<ActivityStats>> {
    const filters = await this.filtersFor(req, query, orgId);
    const since = startOfToday();

    const [total, today, actors, deletions, needsAttention] = await Promise.all([
      this.repo.count(filters),
      this.repo.countSince(filters, since),
      this.repo.distinctActors(filters, since),
      this.repo.countWhere(filters, { action: AuditAction.DELETE }),
      this.repo.countWhere(filters, { severity: { in: [AuditSeverity.WARNING, AuditSeverity.CRITICAL] } }),
    ]);

    return ok({ total, today, actors, deletions, needs_attention: needsAttention }, 'Activity stats retrieved');
  }

  async facets(req: Request, orgId: bigint, query: ActivityFiltersQuery): Promise<Envelope<ActivityFacets>> {
    const filters = await this.filtersFor(req, query, orgId);

    const [actions, severities, entityTypes, actors, branches] = await Promise.all([
      this.repo.facetActions(filters),
      this.repo.facetSeverities(filters),
      this.repo.facetEntityTypes(filters),
      this.repo.facetActors(filters),
      this.repo.facetBranches(filters),
    ]);

    const branchNames = await this.repo.branchNames(
      branches.map((b) => b.branch_id).filter((id): id is bigint => id !== null),
    );

    return ok(
      {
        actions: actions.map((a) => ({ value: a.action, count: a._count._all })),
        severities: severities.map((s) => ({ value: s.severity, count: s._count._all })),
        entity_types: entityTypes.map((e) => ({ value: e.entity_type, count: e._count._all })),
        actors: actors
          .filter((a) => a.actor_user_id !== null)
          .map((a) => ({
            value: a.actor_user_id!.toString(),
            label: a.actor_name ?? a.actor_email,
            count: a._count._all,
          })),
        branches: branches
          .filter((b) => b.branch_id !== null)
          .map((b) => ({
            value: b.branch_id!.toString(),
            label: branchNames.get(b.branch_id!.toString()) ?? null,
            count: b._count._all,
          })),
      },
      'Activity filters retrieved',
    );
  }

  /** Every change to one record — the History drawer opened from a module table. */
  async history(
    req: Request,
    orgId: bigint,
    entityType: string,
    entityId: string,
    limit: number,
  ): Promise<Envelope<{ items: ActivityItem[]; total: number }>> {
    const scope = await getBranchScope(req);
    const filters: ActivityFilters = {
      organizationId: orgId,
      entityType: [entityType],
      entityId,
      branchIn: resolveBranchWhere(undefined, scope),
      // No branch can be requested here, so a scoped caller always gets the widening.
      includeOrgLevel: scope.allowed !== null,
    };

    const rows = await this.repo.history(filters, limit);
    const total = await this.repo.count(filters);
    const branchNames = await this.branchNamesFor(rows);

    return ok({ items: rows.map((r) => this.toItem(r, branchNames)), total }, 'Record history retrieved');
  }
}

export const activityService = new ActivityService();
