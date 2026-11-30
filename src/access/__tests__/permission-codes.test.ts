import { jest } from '@jest/globals';
import { createAccessControl } from '@/access/create-access-control';
import type { AccessControlDeps, AuthContext } from '@/access/types';

/**
 * `permissionCodesOf` is the seam a service builds on to answer several `can I do X` questions
 * (view / approve / manage / …) on one DTO at once: one request must not turn into
 * one `resolvePermissions` DB round trip per question. This pins the one property that
 * matters — it shares the SAME per-request cache `requirePermission` already fills — rather
 * than re-testing RBAC decisions `access.test.ts` already covers.
 */

function makeCtx(opts: { roleId?: bigint | null } = {}): AuthContext {
  return {
    user: { id: 1n },
    organization: { id: 1n },
    membership: {
      is_owner: false,
      role_id: opts.roleId === undefined ? 1n : opts.roleId,
      default_branch_id: null,
      branch_access: [],
    },
  } as unknown as AuthContext;
}

function makeAC(perms: string[] = []) {
  const resolvePermissions = jest.fn(async () => perms);
  const loadPolicies = jest.fn(async () => []);
  const loadContext = jest.fn(async () => makeCtx());
  const deps: AccessControlDeps = { loadContext, resolvePermissions, loadPolicies };
  return { ac: createAccessControl(deps), resolvePermissions, loadContext };
}

describe('permissionCodesOf', () => {
  const req = () => ({ auth: { userId: 1n, orgId: 1n } }) as never;

  it('resolves the caller role\'s codes', async () => {
    const { ac } = makeAC(['platform.users.read', 'platform.users.manage']);
    await expect(ac.permissionCodesOf(req())).resolves.toEqual([
      'platform.users.read',
      'platform.users.manage',
    ]);
  });

  it('memoizes on the request: a second call reuses the cached result', async () => {
    const { ac, resolvePermissions } = makeAC(['platform.users.read']);
    const r = req();
    await ac.permissionCodesOf(r);
    await ac.permissionCodesOf(r);
    expect(resolvePermissions).toHaveBeenCalledTimes(1);
  });

  it('does not memoize across two different requests', async () => {
    const { ac, resolvePermissions } = makeAC(['platform.users.read']);
    await ac.permissionCodesOf(req());
    await ac.permissionCodesOf(req());
    expect(resolvePermissions).toHaveBeenCalledTimes(2);
  });

  /**
   * The property that justifies this function existing at all: a route that already ran
   * `requirePermission` (filling the cache) and then calls `permissionCodesOf` in its
   * controller/service must not pay for a second lookup. Building `viewer.can` from six
   * separate `can()` calls instead — the naive approach — would cost six queries per request,
   * since the public `can()` deliberately carries no cache of its own.
   */
  it('shares its cache with requirePermission on the same request', async () => {
    const { ac, resolvePermissions, loadContext } = makeAC(['platform.users.manage']);
    const r = req();
    loadContext.mockResolvedValue(makeCtx());
    await new Promise<void>((resolve) => {
      ac.requirePermission('platform.users.manage')(r, {} as never, (() => resolve()) as never);
    });
    await ac.permissionCodesOf(r);
    expect(resolvePermissions).toHaveBeenCalledTimes(1);
  });
});
