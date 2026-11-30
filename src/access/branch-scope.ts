import { ForbiddenError } from '@/common/errors';
import type { AuthContext, BranchScope } from './types';

/**
 * Branch scope (a built-in ABAC dimension). Resolved LIVE from the membership row
 * every request — never from the JWT, which would go stale when a member's branch
 * assignment changes mid-session. Owners are unscoped (`allowed = null`).
 *
 * Port of the FastAPI reference `app/core/security/branch_scope.py`.
 */

/**
 * This system has no branches (removed — the department is one organization), so a member
 * operates no branch subset: every caller is UNSCOPED, as an owner used to be.
 */
export function branchIdsOf(_membership: AuthContext['membership']): bigint[] {
  return [];
}

export function branchScopeFromMembership(_membership: AuthContext['membership']): BranchScope {
  return { allowed: null, defaultBranchId: null };
}

export function resolveBranchWhere(
  requestedBranchId: bigint | undefined,
  scope: BranchScope,
): bigint | { in: bigint[] } | undefined {
  if (scope.allowed === null) return requestedBranchId ?? undefined;
  if (requestedBranchId) {
    if (!scope.allowed.has(requestedBranchId)) {
      throw new ForbiddenError('You are not permitted to operate this branch.', {
        error: 'branch_not_permitted',
        branch_id: requestedBranchId,
      });
    }
    return requestedBranchId;
  }
  return { in: [...scope.allowed] };
}
