import { AUDIT_ENTITY } from '@/common/audit/audit-entities';
import { matchConflicts } from './trash.where';
import type { PageArgs, TrashConflict, TrashResource, TrashRowRaw, TrashWhere, Tx } from './trash.types';

/**
 * Every soft-deletable resource, and everything the trash kernel needs to know about it.
 *
 * Adding a resource here gives it a trash list, restore, bulk restore, permanent delete,
 * conflict detection and an audit trail — there is no per-resource controller, service or
 * route. The four `ops` callbacks are the only place a Prisma delegate is named, which is
 * what keeps the whole thing type-safe without a single `any`.
 *
 * Registered today: roles. To add one, append an entry below; the
 * `restoreChildren` field is optional and only needed when the resource owns child rows
 * that were soft-deleted with it.
 */

/**
 * The one cast in the kernel.
 *
 * `TrashWhere` is structurally a valid `where` for every model it is built for — the
 * builder only ever emits columns the resource actually has. TypeScript cannot prove that
 * against unrelated generated types (`OR`/`AND` are `Record<string, unknown>[]`,
 * which no generated `WhereInput` accepts), so the erasure happens here, once, rather than
 * leaking `any` into every call site.
 *
 * `never` rather than a generic: a generic in return position has nothing to infer from
 * and silently resolves to `unknown`, which then fails at every call. `never` is assignable
 * to every `WhereInput`, so the widening is explicit and confined to this line. Everything
 * else about each query — `select`, `data`, `orderBy` — stays fully checked.
 */
const pw = (where: TrashWhere): never => where as unknown as never;

/** Shared list args, so ordering and paging can't drift between resources. */
const listArgs = (where: TrashWhere, page: PageArgs) => ({
  where: pw(where),
  orderBy: { deleted_at: page.order },
  skip: page.skip,
  take: page.take,
});

interface RowLike {
  id: bigint;
  deleted_at: Date | null;
  deleted_by: bigint | null;
}

/** Normalise a selected row into the wire shape. Keeps every `ops.list` to a single expression. */
function rows<T extends RowLike>(
  list: T[],
  label: (r: T) => string | null | undefined,
  sublabel?: (r: T) => string | null | undefined,
): TrashRowRaw[] {
  return list.map((r) => ({
    id: r.id,
    label: label(r) ?? null,
    sublabel: sublabel?.(r) ?? null,
    deleted_at: r.deleted_at,
    deleted_by: r.deleted_by,
  }));
}

const RESTORE = { deleted_at: null, deleted_by: null } as const;

export const TRASH_RESOURCES = {
  roles: {
    key: 'roles',
    // Outside the `modules.*` namespace — `requireTrashPermission` runs whatever code the
    // entry names through the standard `requirePermission`, so this needs no special casing.
    modulePermission: 'platform.roles.manage',
    auditEntity: AUDIT_ENTITY.ROLE,
    // Org-wide. Global system roles carry `organization_id: null` and so can never match
    // `TrashWhere`'s required org id — which is right: they cannot be deleted either.
    branchScopeField: null,
    searchFields: ['name', 'description'],
    ops: {
      count: (db, w) => db.role.count({ where: pw(w) }),
      list: (db, w, p) =>
        db.role
          .findMany({
            ...listArgs(w, p),
            select: { id: true, name: true, description: true, deleted_at: true, deleted_by: true },
          })
          .then((r) =>
            rows(
              r,
              (x) => x.name,
              (x) => x.description,
            ),
          ),
      /**
       * No `restoreChildren`: `deleteRole` never soft-deletes the `RolePermission` rows, so
       * they are still attached and the role comes back with its permission set intact. Safe
       * precisely because a role can only be deleted with zero members.
       */
      restore: (db, w) => db.role.updateMany({ where: pw(w), data: RESTORE }),
      purge: (db, w) => db.role.deleteMany({ where: pw(w) }),
      probeConflicts: async (db, orgId, ids) => {
        const trashed = await db.role.findMany({
          where: { id: { in: ids }, organization_id: orgId },
          select: { id: true, name: true },
        });
        if (!trashed.length) return [];
        const live = await db.role.findMany({
          where: {
            organization_id: orgId,
            deleted_at: null,
            name: { in: trashed.map((t) => t.name) },
          },
          select: { id: true, name: true },
        });
        return conflictsOn(trashed, live, 'name');
      },
    },
  },
} satisfies Record<string, TrashResource>;

export type TrashResourceKey = keyof typeof TRASH_RESOURCES;

export const TRASH_RESOURCE_KEYS = Object.keys(TRASH_RESOURCES) as [
  TrashResourceKey,
  ...TrashResourceKey[],
];

export function trashResource(key: TrashResourceKey): TrashResource {
  return TRASH_RESOURCES[key];
}

/** `matchConflicts` for the common shape: a `name`-labelled row with one scalar unique column. */
function conflictsOn<T extends { id: bigint; name: string | null }>(
  trashed: readonly T[],
  live: readonly T[],
  field: keyof T & string,
): TrashConflict[] {
  const probe = (r: T) => ({ id: r.id, label: r.name, value: (r[field] ?? null) as string | null });
  return matchConflicts(trashed.map(probe), live.map(probe), field);
}

// Keeps the `Tx` import meaningful to readers of the ops signatures above.
export type TrashTx = Tx;
