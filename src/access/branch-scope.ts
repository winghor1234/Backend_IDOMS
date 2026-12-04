import { ForbiddenError } from '@/common/errors';
import type { AuthContext, BranchScope } from './types';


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
