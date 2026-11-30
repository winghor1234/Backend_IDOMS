import { AUDIT_ENTITY } from '@/common/audit/audit-entities';
import { isKnownPermissionCode } from '@/config/permissions';
import { TRASH_RESOURCES } from './trash.registry';
import type { TrashResource } from './trash.types';
import {
  buildTrashWhere,
  matchConflicts,
  purgeAfter,
  toTrashRow,
  TRASH_RETENTION_DAYS,
} from './trash.where';

/**
 * DB-free tests for the trash kernel's pure core: the where-builder that decides what a
 * caller can see, the conflict matcher that decides what may be restored, and the registry
 * invariants that a typo would otherwise break only at runtime, as a 403 or a 500.
 *
 * The queries themselves need Postgres and live behind RUN_INTEGRATION=1.
 */

const ORG = 7n;
const orgScoped = { branchScopeField: null, searchFields: ['name', 'sku'] } as const;
const branchScoped = { branchScopeField: 'branch_id', searchFields: ['name'] } as const;
const selfScoped = { branchScopeField: 'id', searchFields: ['name'] } as const;

describe('buildTrashWhere', () => {
  it('always scopes to the org and selects ONLY soft-deleted rows', () => {
    expect(buildTrashWhere(ORG, orgScoped)).toEqual({
      organization_id: ORG,
      deleted_at: { not: null },
    });
  });

  it('is the exact complement of the rest of the codebase — never `deleted_at: null`', () => {
    const where = buildTrashWhere(ORG, orgScoped);
    expect(where.deleted_at).not.toBeNull();
    expect(where.deleted_at).toEqual({ not: null });
  });

  it('ignores branch scope for an org-wide resource, even when one is supplied', () => {
    const where = buildTrashWhere(ORG, orgScoped, { branchWhere: { in: [1n, 2n] } });
    expect(where.branch_id).toBeUndefined();
    expect(where.AND).toBeUndefined();
  });

  it('applies a multi-branch clamp for a branch-scoped resource', () => {
    const where = buildTrashWhere(ORG, branchScoped, { branchWhere: { in: [11n, 12n] } });
    expect(where.branch_id).toEqual({ in: [11n, 12n] });
  });

  it('applies a single-branch filter when one branch was requested', () => {
    expect(buildTrashWhere(ORG, branchScoped, { branchWhere: 11n }).branch_id).toBe(11n);
  });

  it('clamps a member with NO branches to an empty set rather than showing everything', () => {
    // `resolveBranchWhere` returns `{ in: [] }` for a member with no assignments; the
    // builder must pass that through, because dropping it would make a blind member
    // org-wide — the exact inversion branch scope exists to prevent.
    expect(buildTrashWhere(ORG, branchScoped, { branchWhere: { in: [] } }).branch_id).toEqual({
      in: [],
    });
  });

  it('puts the branch clause on AND for a resource scoped by its own primary key', () => {
    // `Branch` has no `branch_id`; its scope lands on `id`, which the ids filter also
    // targets — so the two must compose instead of overwriting each other.
    const where = buildTrashWhere(ORG, selfScoped, { branchWhere: { in: [3n] }, ids: [3n, 4n] });
    expect(where.AND).toEqual([{ id: { in: [3n] } }]);
    expect(where.id).toEqual({ in: [3n, 4n] });
  });

  it('restricts to the requested ids', () => {
    expect(buildTrashWhere(ORG, orgScoped, { ids: [1n, 2n] }).id).toEqual({ in: [1n, 2n] });
  });

  it('omits the id filter for an empty selection rather than matching everything', () => {
    expect(buildTrashWhere(ORG, orgScoped, { ids: [] }).id).toBeUndefined();
  });

  it('expands a search across every declared field', () => {
    expect(buildTrashWhere(ORG, orgScoped, { search: 'latte' }).OR).toEqual([
      { name: { contains: 'latte', mode: 'insensitive' } },
      { sku: { contains: 'latte', mode: 'insensitive' } },
    ]);
  });

  it('ignores a blank search instead of matching the empty string', () => {
    expect(buildTrashWhere(ORG, orgScoped, { search: '   ' }).OR).toBeUndefined();
  });

  it('ignores search entirely for a resource that declares no searchable fields', () => {
    expect(
      buildTrashWhere(ORG, { branchScopeField: null, searchFields: [] }, { search: 'x' }).OR,
    ).toBeUndefined();
  });
});

describe('purgeAfter', () => {
  it('is the retention window past the deletion, computed rather than stored', () => {
    const deletedAt = new Date('2026-08-01T00:00:00.000Z');
    const expected = new Date(deletedAt.getTime() + TRASH_RETENTION_DAYS * 86_400_000);
    expect(purgeAfter(deletedAt)).toEqual(expected);
  });
});

describe('toTrashRow', () => {
  it('falls back to #id so a nameless row is still identifiable', () => {
    const row = toTrashRow({
      id: 42n,
      label: null,
      sublabel: null,
      deleted_at: new Date(),
      deleted_by: null,
    });
    expect(row.label).toBe('#42');
    expect(row.sublabel).toBeNull();
  });

  it('treats a whitespace-only name as missing', () => {
    const row = toTrashRow({
      id: 9n,
      label: '  ',
      sublabel: '  ',
      deleted_at: new Date(),
      deleted_by: null,
    });
    expect(row.label).toBe('#9');
    expect(row.sublabel).toBeNull();
  });

  it('carries the actor through for the "deleted by" line', () => {
    const row = toTrashRow({
      id: 1n,
      label: 'Latte',
      sublabel: 'SKU-1',
      deleted_at: new Date(),
      deleted_by: 5n,
    });
    expect(row).toMatchObject({ label: 'Latte', sublabel: 'SKU-1', deleted_by: 5n });
  });
});

describe('matchConflicts', () => {
  const trashed = [{ id: 1n, label: 'Old Latte', value: 'BC-1' }];

  it('reports a live row holding the same value', () => {
    const live = [{ id: 99n, label: 'New Latte', value: 'BC-1' }];
    expect(matchConflicts(trashed, live, 'barcode')).toEqual([
      {
        id: 1n,
        label: 'Old Latte',
        field: 'barcode',
        value: 'BC-1',
        live_id: 99n,
        live_label: 'New Latte',
      },
    ]);
  });

  it('reports nothing when the value is free', () => {
    expect(
      matchConflicts(trashed, [{ id: 99n, label: 'Mocha', value: 'BC-2' }], 'barcode'),
    ).toEqual([]);
  });

  it('never treats null as a collision — two rows without a barcode do not conflict', () => {
    expect(
      matchConflicts(
        [{ id: 1n, label: 'A', value: null }],
        [{ id: 2n, label: 'B', value: null }],
        'barcode',
      ),
    ).toEqual([]);
  });

  it('keeps branch-scoped uniques apart — the same table name in another branch is fine', () => {
    const t = [{ id: 1n, label: 'T1', value: 'T1', scope: '10' }];
    const otherBranch = [{ id: 2n, label: 'T1', value: 'T1', scope: '20' }];
    const sameBranch = [{ id: 3n, label: 'T1', value: 'T1', scope: '10' }];
    expect(matchConflicts(t, otherBranch, 'name')).toEqual([]);
    expect(matchConflicts(t, sameBranch, 'name')).toHaveLength(1);
  });

  it('falls back to #id when neither side has a usable label', () => {
    const [conflict] = matchConflicts(
      [{ id: 1n, label: null, value: 'X' }],
      [{ id: 2n, label: '', value: 'X' }],
      'code',
    );
    expect(conflict).toMatchObject({ label: '#1', live_label: '#2' });
  });
});

describe('registry invariants', () => {
  const entries = Object.entries(TRASH_RESOURCES) as [string, TrashResource][];
  const auditEntities = new Set<string>(Object.values(AUDIT_ENTITY));

  it('registers exactly roles', () => {
    expect(Object.keys(TRASH_RESOURCES).sort()).toEqual(['roles']);
  });

  it.each(entries)('%s declares a permission code that is actually seeded', (_key, resource) => {
    // A typo here would 403 every request for that resource instead of failing loudly at boot.
    expect(isKnownPermissionCode(resource.modulePermission)).toBe(true);
  });

  it.each(entries)('%s declares an audit entity from the shared vocabulary', (_key, resource) => {
    expect(auditEntities.has(resource.auditEntity)).toBe(true);
  });

  it.each(entries)('%s uses its own object key as its key field', (key, resource) => {
    expect(resource.key).toBe(key);
  });

  it('scopes every branch-bound resource, and only those', () => {
    // Neither is scoped by a `branch_id` column: roles are org-wide,
    // and a branch is scoped by its own primary key.
    const scoped = entries.filter(([, r]) => r.branchScopeField === 'branch_id').map(([k]) => k);
    expect(scoped).toEqual([]);
    expect(TRASH_RESOURCES.roles.branchScopeField).toBeNull();
  });

  it('gives every resource a conflict probe', () => {
    // Each has a unique value a live row could occupy while the trashed one waits:
    // a branch code and a role name.
    const withoutProbe = entries.filter(([, r]) => !('probeConflicts' in r.ops)).map(([k]) => k);
    expect(withoutProbe).toEqual([]);
  });
});
