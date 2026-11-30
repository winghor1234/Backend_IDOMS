import type { Request, RequestHandler } from 'express';
import type { AuthContext, AuthPrincipal } from '@/common/types/context';

export type { AuthContext, AuthPrincipal };

/**
 * Principal attributes derived from an `AuthContext`, consumed by `can()`, the
 * branch-scope resolver, and the policy evaluator. Everything the authorization
 * layer decides on is expressed here — role, ownership, branch assignments.
 */
export interface PrincipalAttrs {
  userId: bigint;
  organizationId: bigint;
  isOwner: boolean;
  roleId: bigint | null;
  branchIds: bigint[];
}

export type PolicyEffectValue = 'ALLOW' | 'DENY';

/** A stored `Policy` row narrowed to what the evaluator needs. */
export interface PolicyRule {
  effect: PolicyEffectValue;
  action: string; // verb or '*'
  subject: string; // resource type or '*'
  conditions?: unknown | null; // JSON condition matcher (see policy.ts)
  role_id?: bigint | null; // null = applies to every member of the org
}

/** Machine-readable denial reasons (stable; surfaced in 403 payloads). */
export type DenyReason = 'permission_denied' | 'branch_not_permitted' | 'policy_denied';

export interface Decision {
  allowed: boolean;
  reason?: DenyReason;
}

/** Input to the single authorization seam `can()`. */
export interface CanInput {
  ctx: AuthContext;
  /** RBAC permission code, e.g. `platform.roles.manage`. */
  permission?: string;
  /** ABAC verb (read|create|update|delete|manage). Pair with `subject`. */
  action?: string;
  /** ABAC resource type (Branch|Role|User|Policy|*). Pair with `action`. */
  subject?: string;
  /** The resource under decision — its attributes are matched by policy conditions. */
  resource?: Record<string, unknown> | null;
  /** When set, enforces branch scope (non-owner must have this branch assigned). */
  branchId?: bigint | null;
}

/** The branches a caller may operate. `allowed = null` = unscoped (owner). */
export interface BranchScope {
  allowed: ReadonlySet<bigint> | null;
  defaultBranchId: bigint | null;
}

/** Loads the resource a policy point-check runs against (for `requirePolicy`). */
export type ResourceLoader = (
  req: Request,
  ctx: AuthContext,
) => Promise<Record<string, unknown> | null> | Record<string, unknown> | null;

/**
 * The data-access seams the library needs. The app supplies Prisma-backed
 * implementations in `src/access/instance.ts`; another Express app can adopt the
 * library by providing its own. This is what makes `src/access/` portable.
 */
export interface AccessControlDeps {
  loadContext(userId: bigint, orgId: bigint | null): Promise<AuthContext>;
  resolvePermissions(roleId: bigint | null): Promise<string[]>;
  loadPolicies(organizationId: bigint, roleId: bigint | null): Promise<PolicyRule[]>;
}

/** The public instance produced by `createAccessControl(deps)`. */
export interface AccessControl {
  ensureAuthContext(req: Request): Promise<AuthContext>;
  loadUserOrg: RequestHandler;
  requirePermission(code: string): RequestHandler;
  requireAnyPermission(...codes: string[]): RequestHandler;
  requirePolicy(action: string, subject: string, loadResource?: ResourceLoader): RequestHandler;
  getBranchScope(req: Request): Promise<BranchScope>;
  can(input: CanInput): Promise<Decision>;
  /**
   * Every RBAC code the caller's role holds, req-memoized (the same cache `requirePermission`
   * fills). For a service that has to answer several `can I do X / Y / Z` questions on ONE
   * DTO — a `viewer.can` block built from six-plus codes per request — this is one shared
   * lookup instead of six separate `can()` calls, each of which re-queries: `can()` is the
   * single-decision seam and deliberately carries no cache of its own (see its docblock).
   */
  permissionCodesOf(req: Request): Promise<string[]>;
}
