import type { Request, RequestHandler } from 'express';
import { asyncHandler } from '@/common/utils/asyncHandler';
import { ForbiddenError, UnauthorizedError } from '@/common/errors';
import type { AccessControl, AccessControlDeps, AuthContext, BranchScope, CanInput, Decision } from './types';
import { branchScopeFromMembership } from './branch-scope';

export function createAccessControl(deps: AccessControlDeps): AccessControl {
  const permsCache = new WeakMap<Request, Promise<string[]>>();

  async function ensureAuthContext(req: Request): Promise<AuthContext> {
    if (req.authContext) return req.authContext;
    if (!req.auth) throw new UnauthorizedError('Not authenticated');
    const ctx = await deps.loadContext(req.auth.userId, req.auth.orgId);
    req.authContext = ctx;
    return ctx;
  }

  const loadUserOrg: RequestHandler = asyncHandler(async (req, _res, next) => {
    await ensureAuthContext(req);
    next();
  });

  /**
   * The decision. Order: (1) branch scope — non-owner must have the branch;
   * (2) RBAC — owner or the role holds the code.
   */
  function decide(input: CanInput, perms: string[]): Decision {
    // One rule for every caller: the membership's branch scope (unscoped = any branch).
    const scope = branchScopeFromMembership(input.ctx.membership);
    if (input.branchId && scope.allowed !== null && !scope.allowed.has(input.branchId)) {
      return { allowed: false, reason: 'branch_not_permitted' };
    }
    if (!input.permission || input.ctx.membership.is_owner || perms.includes(input.permission)) {
      return { allowed: true };
    }
    return { allowed: false, reason: 'permission_denied' };
  }

  function permsFor(req: Request, roleId: bigint | null): Promise<string[]> {
    let p = permsCache.get(req);
    if (!p) {
      p = deps.resolvePermissions(roleId);
      permsCache.set(req, p);
    }
    return p;
  }

  /** The request's RBAC codes (req-memoized) together with its context. */
  async function contextAndPerms(req: Request): Promise<[AuthContext, string[]]> {
    const ctx = await ensureAuthContext(req);
    return [ctx, await permsFor(req, ctx.membership.role_id ?? null)];
  }

  /** Public seam — callable from a service with just a context (no req cache). */
  async function can(input: CanInput): Promise<Decision> {
    const roleId = input.ctx.membership.role_id ?? null;
    const perms = input.permission ? await deps.resolvePermissions(roleId) : [];
    return decide(input, perms);
  }

  function requirePermission(code: string): RequestHandler {
    return asyncHandler(async (req, _res, next) => {
      const [ctx, perms] = await contextAndPerms(req);
      if (!decide({ ctx, permission: code }, perms).allowed) throw new ForbiddenError(`Permission denied: ${code}`);
      next();
    });
  }

  function requireAnyPermission(...codes: string[]): RequestHandler {
    return asyncHandler(async (req, _res, next) => {
      const [ctx, perms] = await contextAndPerms(req);
      const ok = codes.some((code) => decide({ ctx, permission: code }, perms).allowed);
      if (!ok) throw new ForbiddenError(`Permission denied: requires one of ${codes.join(', ')}`);
      next();
    });
  }

  async function getBranchScope(req: Request): Promise<BranchScope> {
    const ctx = await ensureAuthContext(req);
    return branchScopeFromMembership(ctx.membership);
  }

  /** See the docblock on `AccessControl.permissionCodesOf` — reuses the same `permsFor` cache. */
  async function permissionCodesOf(req: Request): Promise<string[]> {
    const [, perms] = await contextAndPerms(req);
    return perms;
  }

  return {
    ensureAuthContext,
    loadUserOrg,
    requirePermission,
    requireAnyPermission,
    getBranchScope,
    can,
    permissionCodesOf,
  };
}
