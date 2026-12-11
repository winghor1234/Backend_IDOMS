/**
 * Access-control library — the single public surface for authentication, RBAC,
 * and branch scope. App code imports from `@/access`, never
 * a deep path. See ./README.md for the adoption recipe.
 */

// Types
export type {
  AccessControl,
  AccessControlDeps,
  AuthContext,
  AuthPrincipal,
  BranchScope,
  CanInput,
  Decision,
  DenyReason,
} from './types';

// Pure mechanics (portable, no app deps)
export { authGuard, bearerToken } from './guards';
export {
  assertSessionLive,
  clearSessionStateCache,
  isSessionLive,
  noteSessionRevoked,
  noteUserSessionsRevoked,
  setSessionStateReader,
  type SessionLiveness,
  type SessionStateReader,
} from './session-state';
export { branchIdsOf, branchScopeFromMembership, resolveBranchWhere } from './branch-scope';
export {
  definePermissionCatalog,
  humanize,
  moduleActionCodes,
  permissionSeedsFromCodes,
  type CatalogInput,
  type PermissionCatalog,
  type PermissionSeed,
  type RoleSeed,
} from './catalog';
export {
  signAccessToken,
  signRefreshToken,
  verifyAccessToken,
  verifyRefreshToken,
  generateOpaqueToken,
  hashOpaqueToken,
  type AccessTokenPayload,
  type RefreshTokenPayload,
} from './tokens';
export { createAccessControl } from './create-access-control';

// The wired app instance (Prisma-backed)
export {
  accessControl,
  ensureAuthContext,
  loadUserOrg,
  requirePermission,
  requireAnyPermission,
  getBranchScope,
  can,
  permissionCodesOf,
} from './instance';
