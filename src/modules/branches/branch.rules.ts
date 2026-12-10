/** Who refers to a branch: staff and companies (businesses) assigned to it. */
export interface BranchUsage {
  members: number;
  companies: number;
}

/**
 * Why a branch cannot be deleted, or null when it can. The main branch never goes (another one
 * must take over first); a branch with people or businesses is deactivated instead.
 */
export function deleteBlock(branch: { is_main: boolean }, usage: BranchUsage): 'main' | 'used' | null {
  if (branch.is_main) return 'main';
  return usage.members + usage.companies > 0 ? 'used' : null;
}

/**
 * The status flags a save ends with. Becoming the main branch also switches it on; the main
 * branch itself can never be switched off (`null` = refused).
 */
export function nextFlags(
  current: { is_main: boolean; is_active: boolean },
  edit: { is_main?: true; is_active?: boolean },
): { is_main: boolean; is_active: boolean } | null {
  const isMain = current.is_main || edit.is_main === true;
  const isActive = edit.is_active ?? current.is_active;
  if (isMain && edit.is_active === false) return null;
  return { is_main: isMain, is_active: isMain ? true : isActive };
}
