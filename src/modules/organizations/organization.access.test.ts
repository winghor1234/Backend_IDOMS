import { OrganizationStatus } from '@/config/constants';
import { OrganizationArchivedError, OrganizationSuspendedError } from '@/common/errors';
import { assertOrgAccessible, toAccessStatus } from './organization.service';

/**
 * The access gate in one predicate. `loadContext` calls `assertOrgAccessible` on every
 * org-scoped request, so a wrong answer here either locks out paying customers or lets a
 * suspended tenant keep operating. Both failure directions are covered.
 *
 * The distinct error CLASSES matter as much as the throw: the SPA branches on
 * `err.code`, and merging suspended into archived (or into a plain 403) would send a
 * suspended customer the wrong screen.
 */
describe('assertOrgAccessible', () => {
  const base = { status: OrganizationStatus.ACTIVE, deleted_at: null as Date | null };

  it('permits an ACTIVE org', () => {
    expect(() => assertOrgAccessible(base)).not.toThrow();
  });

  it('rejects a SUSPENDED org with organization_suspended', () => {
    try {
      assertOrgAccessible({ ...base, status: OrganizationStatus.SUSPENDED });
      throw new Error('expected assertOrgAccessible to throw');
    } catch (err) {
      expect(err).toBeInstanceOf(OrganizationSuspendedError);
      expect((err as OrganizationSuspendedError).code).toBe('organization_suspended');
      expect((err as OrganizationSuspendedError).statusCode).toBe(403);
    }
  });

  it('rejects an ARCHIVED org with organization_archived', () => {
    try {
      assertOrgAccessible({ ...base, status: OrganizationStatus.ARCHIVED });
      throw new Error('expected assertOrgAccessible to throw');
    } catch (err) {
      expect(err).toBeInstanceOf(OrganizationArchivedError);
      expect((err as OrganizationArchivedError).code).toBe('organization_archived');
    }
  });

  it('treats a soft-deleted row as archived even if status still reads ACTIVE', () => {
    // Defence in depth: the repo normally filters these out, but a leaked deleted row
    // must fail closed, not fall through to "accessible".
    expect(() =>
      assertOrgAccessible({ status: OrganizationStatus.ACTIVE, deleted_at: new Date() }),
    ).toThrow(OrganizationArchivedError);
  });
});

describe('toAccessStatus', () => {
  it('returns the enum value for a live org', () => {
    expect(toAccessStatus({ status: OrganizationStatus.SUSPENDED, deleted_at: null })).toBe(
      OrganizationStatus.SUSPENDED,
    );
  });

  it('reports ARCHIVED for a soft-deleted row regardless of the stored status', () => {
    expect(toAccessStatus({ status: OrganizationStatus.ACTIVE, deleted_at: new Date() })).toBe(
      OrganizationStatus.ARCHIVED,
    );
  });
});
