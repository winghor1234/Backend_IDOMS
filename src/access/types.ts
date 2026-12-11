import type { Request, RequestHandler } from 'express';
import type { AuthContext, AuthPrincipal } from '@/common/types/context';

export type { AuthContext, AuthPrincipal };

/** Machine-readable denial reasons (stable; surfaced in 403 payloads). */
export type DenyReason = 'permission_denied' | 'branch_not_permitted';

export interface Decision {
  allowed: boolean;
  reason?: DenyReason;
}

/** Input to the single authorization seam `can()`. */
export interface CanInput {
  ctx: AuthContext;
  /** RBAC permission code, e.g. `platform.roles.manage`. */
  permission?: string;
  /** When set, enforces branch scope (non-owner must have this branch assigned). */
  branchId?: bigint | null;
}

/** The branches a caller may operate. `allowed = null` = unscoped (owner). */
export interface BranchScope {
  allowed: ReadonlySet<bigint> | null;
  defaultBranchId: bigint | null;
}

/**
 * The data-access seams the library needs. The app supplies Prisma-backed
 * implementations in `src/access/instance.ts`; another Express app can adopt the
 * library by providing its own. This is what makes `src/access/` portable.
 */
export interface AccessControlDeps {
  loadContext(userId: bigint, orgId: bigint | null): Promise<AuthContext>;
  resolvePermissions(roleId: bigint | null): Promise<string[]>;
}

/** The public instance produced by `createAccessControl(deps)`. */
export interface AccessControl {
  ensureAuthContext(req: Request): Promise<AuthContext>;
  loadUserOrg: RequestHandler;
  requirePermission(code: string): RequestHandler;
  requireAnyPermission(...codes: string[]): RequestHandler;
  getBranchScope(req: Request): Promise<BranchScope>;
  can(input: CanInput): Promise<Decision>;

  permissionCodesOf(req: Request): Promise<string[]>;
}
