/**
 * Which records a staff member sees (design `Doc_Access`: "users see only their assigned branch's
 * data"). A record belongs to the branch of its business (`company.branch_id`).
 */
export type DataScope = { readonly all: true } | { readonly all: false; readonly branchId: bigint };

export const ALL_BRANCHES: DataScope = { all: true };

/** No branch ("ທຸກສາຂາ") or the main branch (ສຳນັກງານໃຫຍ່) → every branch; a provincial one → its own. */
export function dataScopeOf(branch: { id: bigint; is_main: boolean } | null): DataScope {
  return !branch || branch.is_main ? ALL_BRANCHES : { all: false, branchId: branch.id };
}

/** A business without a branch is seen only by those who see every branch. */
export function inScope(scope: DataScope, branchId: bigint | null): boolean {
  return scope.all || branchId === scope.branchId;
}

/** The branch a new business gets when the form names none: the user's own, else the main one. */
export function defaultCompanyBranch(scope: DataScope, mainBranchId: bigint | null): bigint | null {
  return scope.all ? mainBranchId : scope.branchId;
}
