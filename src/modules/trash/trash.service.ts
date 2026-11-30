import type { Request } from 'express';
import { userLabel } from '@/common/utils/user-label';
import { AuditAction, AuditSeverity } from '@/generated/prisma/client';
import { recordAudit } from '@/common/audit/audit-recorder';
import { logger } from '@/config/logger';
import { ensureAuthContext, getBranchScope, resolveBranchWhere } from '@/access';
import { prisma, withTransaction } from '@/infra/prisma';
import { getStorage } from '@/infra/storage';
import { roleService } from '@/modules/roles/role.service';
import { type Envelope, ok, paginated } from '@/common/http/envelope';
import { toOffset } from '@/common/http/page-query';
import { TRASH_RESOURCES, trashResource, type TrashResourceKey } from './trash.registry';
import type { TrashListQuery } from './trash.schema';
import type { TrashConflict, TrashResource, TrashRow, TrashWhere } from './trash.types';
import { buildTrashWhere, toTrashRow, TRASH_RETENTION_DAYS } from './trash.where';

export interface TrashSummaryItem {
  resource: TrashResourceKey;
  count: number;
}

export interface TrashRestoreResult {
  requested: number;
  restored: number;
  conflicts: TrashConflict[];
}

export interface TrashPurgeResult {
  requested: number;
  purged: number;
}

class TrashService {
  // ── Read ─────────────────────────────────────────────────────────────────────

  async list(
    req: Request,
    orgId: bigint,
    query: TrashListQuery,
  ): Promise<Envelope<{ items: TrashRow[]; pagination: unknown }>> {
    const resource = trashResource(query.resource);
    const where = await this.scopedWhere(req, orgId, resource, {
      branchId: query.branch_id ?? undefined,
      search: query.search,
    });

    const [items, total] = await Promise.all([
      resource.ops.list(prisma, where, {
        skip: toOffset(query.page, query.limit),
        take: query.limit,
        order: query.order,
      }),
      resource.ops.count(prisma, where),
    ]);

    const rows = items.map(toTrashRow);
    await this.attachActors(rows);
    return paginated(rows, total, query.page, query.limit) as Envelope<{
      items: TrashRow[];
      pagination: unknown;
    }>;
  }

  /**
   * Per-resource counts for the Trash Center.
   *
   * Filtered to the resources the caller may actually see, so a tab never appears that
   * would 403 the moment it is opened. Permissions are resolved once here rather than
   * through fourteen `can()` calls, each of which would re-query the role's codes.
   */
  async summary(
    req: Request,
    orgId: bigint,
  ): Promise<Envelope<{ items: TrashSummaryItem[]; total: number; retention_days: number }>> {
    const visible = await this.visibleResources(req);
    const counts = await Promise.all(
      visible.map(async (resource) => ({
        resource: resource.key as TrashResourceKey,
        count: await resource.ops.count(prisma, await this.scopedWhere(req, orgId, resource, {})),
      })),
    );
    const items = counts.filter((c) => c.count > 0);
    return ok(
      {
        items,
        total: items.reduce((sum, c) => sum + c.count, 0),
        retention_days: TRASH_RETENTION_DAYS,
      },
      'Success',
    );
  }

  // ── Restore ──────────────────────────────────────────────────────────────────

  /**
   * Un-delete a selection.
   *
   * Conflicts are REPORTED, not thrown: a bulk restore is routinely part-success, and
   * failing all twenty because one row is blocked would be the wrong trade. The caller
   * gets back exactly which rows are blocked and by which live record, so the UI can offer
   * something better than a dead-end error.
   *
   * `conflicts` is empty in practice today — see the note on `matchConflicts` for why the
   * schema's non-partial unique constraints make the collision unreachable through the app.
   * The shape is here so that adopting partial unique indexes later is a schema change
   * rather than an API change.
   */
  async restore(
    req: Request,
    orgId: bigint,
    key: TrashResourceKey,
    ids: bigint[],
  ): Promise<Envelope<TrashRestoreResult>> {
    const resource = trashResource(key);
    const scope = await this.scopedWhere(req, orgId, resource, { ids });

    // Labels are read BEFORE the update — after it the rows are no longer in the trash
    // query, and the audit entry would have nothing to name.
    const targets = await resource.ops.list(prisma, scope, {
      skip: 0,
      take: ids.length,
      order: 'desc',
    });
    const visibleIds = targets.map((t) => t.id);
    if (visibleIds.length === 0) {
      return ok({ requested: ids.length, restored: 0, conflicts: [] }, 'Nothing to restore');
    }

    const conflicts = (await resource.ops.probeConflicts?.(prisma, orgId, visibleIds)) ?? [];
    const blocked = new Set(conflicts.map((c) => c.id.toString()));
    const restorable = visibleIds.filter((id) => !blocked.has(id.toString()));


    let restored = 0;
    if (restorable.length > 0) {
      const where = await this.scopedWhere(req, orgId, resource, { ids: restorable });
      restored = await withTransaction(async (tx) => {
        const res = await resource.ops.restore(tx, where);
        await resource.ops.restoreChildren?.(tx, orgId, restorable);
        return res.count;
      });

      for (const row of targets.filter((t) => !blocked.has(t.id.toString()))) {
        recordAudit({
          action: AuditAction.RESTORE,
          entityType: resource.auditEntity,
          entityId: row.id,
          entityLabel: row.label,
          summaryKey: 'audit.summary.restored',
          summaryParams: { item: row.label },
          // A restore is itself undoable — the row can simply be deleted again.
          reversible: true,
        });
      }
    }

    return ok(
      { requested: ids.length, restored, conflicts },
      conflicts.length > 0 ? 'Some records could not be restored' : 'Restored successfully',
    );
  }

  // ── Permanent delete ─────────────────────────────────────────────────────────

  /**
   * Irreversible. Children go first (several models' FKs do not cascade), and storage
   * objects are removed only AFTER the transaction commits — deleting blobs first would
   * leave live rows pointing at nothing whenever the transaction failed.
   */
  async purge(
    req: Request,
    orgId: bigint,
    key: TrashResourceKey,
    ids: bigint[],
  ): Promise<Envelope<TrashPurgeResult>> {
    const resource = trashResource(key);
    const scope = await this.scopedWhere(req, orgId, resource, { ids });

    const targets = await resource.ops.list(prisma, scope, {
      skip: 0,
      take: ids.length,
      order: 'desc',
    });
    const visibleIds = targets.map((t) => t.id);
    if (visibleIds.length === 0) {
      return ok({ requested: ids.length, purged: 0 }, 'Nothing to delete');
    }

    const blobs = (await resource.ops.collectBlobs?.(prisma, orgId, visibleIds)) ?? [];

    const purged = await withTransaction(async (tx) => {
      await resource.ops.purgeChildren?.(tx, orgId, visibleIds);
      const res = await resource.ops.purge(tx, scope);
      return res.count;
    });

    await this.deleteBlobs(blobs);

    for (const row of targets) {
      recordAudit({
        action: AuditAction.DELETE,
        entityType: resource.auditEntity,
        entityId: row.id,
        entityLabel: row.label,
        // The default for DELETE is WARNING, which is right for a soft delete and wrong
        // for one that cannot be undone.
        severity: AuditSeverity.CRITICAL,
        summaryKey: 'audit.summary.purged',
        summaryParams: { item: row.label },
        reversible: false,
      });
    }

    return ok({ requested: ids.length, purged }, 'Permanently deleted');
  }

  // ── Internals ────────────────────────────────────────────────────────────────

  /**
   * The org + trash + branch-scope filter every read and write starts from. Resolving
   * the branch scope here rather than per call site is what stops a scoped member from
   * restoring a row belonging to a branch they cannot see, even by posting a guessed id.
   */
  private async scopedWhere(
    req: Request,
    orgId: bigint,
    resource: TrashResource,
    opts: { ids?: bigint[]; search?: string; branchId?: bigint },
  ): Promise<TrashWhere> {
    let branchWhere: bigint | { in: bigint[] } | undefined;
    if (resource.branchScopeField) {
      branchWhere = resolveBranchWhere(opts.branchId, await getBranchScope(req));
    }
    return buildTrashWhere(orgId, resource, { branchWhere, ids: opts.ids, search: opts.search });
  }

  private async visibleResources(req: Request): Promise<TrashResource[]> {
    const all = Object.values(TRASH_RESOURCES) as TrashResource[];
    const ctx = await ensureAuthContext(req);
    if (ctx.membership.is_owner) return all;
    const codes = new Set(await roleService.getPermissionCodes(ctx.membership.role_id ?? null));
    return all.filter((r) => codes.has(r.modulePermission));
  }

  /** Resolve `deleted_by` ids to display names in one query for the whole page. */
  private async attachActors(rows: TrashRow[]): Promise<void> {
    const ids = [
      ...new Set(rows.map((r) => r.deleted_by).filter((id): id is bigint => id !== null)),
    ];
    if (ids.length === 0) return;
    const users = await prisma.user.findMany({
      where: { id: { in: ids } },
      select: { id: true, name: true, username: true, email: true },
    });
    const byId = new Map(users.map((u) => [u.id.toString(), userLabel(u)]));
    for (const row of rows) {
      row.deleted_by_name = row.deleted_by ? (byId.get(row.deleted_by.toString()) ?? null) : null;
    }
  }

  /**
   * Best-effort. The rows are already gone; a storage object that outlives them is
   * wasted bytes, whereas throwing here would report a completed delete as a failure.
   */
  private async deleteBlobs(keys: string[]): Promise<void> {
    if (keys.length === 0) return;
    const storage = getStorage();
    for (const key of keys) {
      await storage.delete(key).catch((err: unknown) => {
        logger.warn({ err, key }, 'trash: orphaned storage object after purge');
      });
    }
  }
}

export const trashService = new TrashService();
