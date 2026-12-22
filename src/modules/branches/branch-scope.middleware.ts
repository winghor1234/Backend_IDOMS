import type { Request, RequestHandler } from 'express';
import type { DataScope } from '@/common/access/data-scope';
import { orgOf, userOf } from '@/common/http/auth-context';
import { authGuard, loadUserOrg } from '@/common/middleware';
import { asyncHandler } from '@/common/utils/asyncHandler';
import type { ScopedKind } from '@/modules/branches/branch-scope.repository';
import { branchScopeService } from '@/modules/branches/branch-scope.service';
import { branchService } from '@/modules/branches/branch.service';

const loaded = new WeakMap<Request, Promise<DataScope>>();

/** The signed-in member's data scope, loaded once per request. Only behind `authGuard`. */
export function dataScopeOf(req: Request): Promise<DataScope> {
  let scope = loaded.get(req);
  if (!scope) {
    scope = branchService.scopeOf(orgOf(req), userOf(req));
    loaded.set(req, scope);
  }
  return scope;
}

const toId = (raw: unknown): bigint | null => {
  if (typeof raw === 'bigint') return raw;
  return typeof raw === 'string' && /^\d+$/.test(raw) ? BigInt(raw) : null;
};

/**
 * Route guard: the record named by `pick(req)` (default `:id`) must belong to the member's
 * branch, else 404. Place it after the permission check; a missing id is left to the handler.
 */
export function inBranch(kind: ScopedKind, pick: (req: Request) => unknown = (req) => req.params.id): RequestHandler {
  return asyncHandler(async (req, _res, next) => {
    const id = toId(pick(req));
    if (id) await branchScopeService.assertIn(orgOf(req), await dataScopeOf(req), kind, id);
    next();
  });
}

/** For `router.use('/:id', ...scopedById(kind))`: every `/:id…` route of the router, read or write. */
export const scopedById = (kind: ScopedKind): RequestHandler[] => [authGuard, loadUserOrg, inBranch(kind)];
