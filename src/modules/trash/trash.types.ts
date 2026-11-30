import type { Prisma } from '@/generated/prisma/client';

/**
 * Shared vocabulary for the trash kernel.
 *
 * There is ONE implementation of list/restore/permanent-delete for every soft-deletable
 * resource, driven by the registry in `trash.registry.ts`. Everything a resource has to
 * say about itself lives in its registry entry; nothing here is per-resource.
 */

export type Tx = Prisma.TransactionClient;

/**
 * The `where` the kernel builds. Deliberately structural rather than a Prisma
 * `XWhereInput`: one object has to be accepted by fourteen different delegates, and
 * width subtyping makes that work — an entry only ever receives keys its own model has,
 * because `branch_id` is added solely for `branchScoped` resources.
 */
export interface TrashWhere {
  organization_id: bigint;
  deleted_at: { not: null } | { not: null; lte: Date };
  id?: { in: bigint[] };
  branch_id?: bigint | { in: bigint[] };
  OR?: Record<string, unknown>[];
  /** Carries the branch clause for `Branch` itself, where the scope lands on `id`. */
  AND?: Record<string, unknown>[];
}

export interface PageArgs {
  skip: number;
  take: number;
  /** Ordering on `deleted_at`. `asc` surfaces what is closest to being purged. */
  order: 'asc' | 'desc';
}

/** One row as the trash API returns it, normalised across every resource. */
export interface TrashRow {
  id: bigint;
  /** Primary line — the resource's name/title. Never blank: falls back to `#<id>`. */
  label: string;
  /** Secondary line — sku, code, email, reference. Null when the resource has none. */
  sublabel: string | null;
  deleted_at: Date;
  deleted_by: bigint | null;
  /** Resolved display name of whoever deleted it, filled in by the service. */
  deleted_by_name?: string | null;
  /** `deleted_at + TRASH_RETENTION_DAYS`. Advisory only — nothing purges yet. */
  purge_after: Date;
}

/** What an `ops.list` callback returns before the service decorates it. */
export interface TrashRowRaw {
  id: bigint;
  label: string | null;
  sublabel: string | null;
  deleted_at: Date | null;
  deleted_by: bigint | null;
}

/**
 * A restore that cannot proceed because a LIVE row already occupies the unique tuple the
 * trashed row wants back.
 *
 * Reported in a 200 envelope rather than thrown: a bulk restore is routinely part-success,
 * and only an error `code` survives this API's error serialisation, so a thrown 409 could
 * never carry which field collided with which record.
 */
export interface TrashConflict {
  id: bigint;
  label: string;
  /** Column that collided, e.g. `barcode`, `code`, `email`. */
  field: string;
  /** The colliding value, so the message can name it. */
  value: string;
  /** The live record standing in the way. */
  live_id: bigint;
  live_label: string;
}

export interface TrashOps {
  count(db: Tx, where: TrashWhere): Promise<number>;
  list(db: Tx, where: TrashWhere, page: PageArgs): Promise<TrashRowRaw[]>;
  /** `updateMany` clearing `deleted_at`. Scoped by the same `where` the list uses. */
  restore(db: Tx, where: TrashWhere): Promise<{ count: number }>;
  /** Hard `deleteMany`. Only reachable through the permanent-delete route. */
  purge(db: Tx, where: TrashWhere): Promise<{ count: number }>;
  /**
   * Rows that are soft-deleted alongside the parent and must come back with it
   * (line items, option groups). Run inside the restore transaction.
   */
  restoreChildren?(db: Tx, orgId: bigint, parentIds: bigint[]): Promise<void>;
  /** Hard-delete children before the parent, for models whose FKs do not cascade. */
  purgeChildren?(db: Tx, orgId: bigint, parentIds: bigint[]): Promise<void>;
  /**
   * Find live rows blocking a restore. Omitted when the model has no unique
   * constraint that a live row could occupy.
   */
  probeConflicts?(db: Tx, orgId: bigint, ids: bigint[]): Promise<TrashConflict[]>;
  /**
   * Storage objects to delete once a purge commits. Returned rather than deleted
   * inline so a failed transaction never destroys a blob it did not remove a row for.
   */
  collectBlobs?(db: Tx, orgId: bigint, ids: bigint[]): Promise<string[]>;
}

export interface TrashResource {
  /** URL segment, i18n key, and the frontend's resource key. */
  key: string;
  /** Owning module's permission code — gates VIEW. */
  modulePermission: string;
  /** `AUDIT_ENTITY` value written to the change history. */
  auditEntity: string;
  /**
   * Where the caller's branch scope lands.
   *   `'branch_id'` — the model has the column (a branch-bound resource)
   *   `'id'`        — the model IS the branch, so the scope filters its own primary key
   *   `null`        — org-wide, or scoped by a `branch_ids[]` array the kernel does not filter on
   */
  branchScopeField: 'branch_id' | 'id' | null;
  /** Columns an ILIKE search covers. Empty disables search for the resource. */
  searchFields: readonly string[];
  ops: TrashOps;
}
