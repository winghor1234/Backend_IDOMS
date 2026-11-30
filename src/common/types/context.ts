import type { Organization, OrganizationMember, User } from '@/generated/prisma/client';

/** The lightweight principal decoded from the access token by `authGuard`. */
export interface AuthPrincipal {
  userId: bigint;
  /** Active organization from the token's `org_id` claim; null for platform staff / no-org tokens. */
  orgId: bigint | null;
  /**
   * Issuing Session id from the token's `sid` claim; null when the token predates the
   * claim (or was minted by the org-switch path). Lets self-service routes spare the
   * caller's own session when revoking the others.
   */
  sid?: bigint | null;
}

/**
 * The fully-resolved request context loaded from the DB by `loadUserOrg`.
 */
export interface AuthContext {
  user: User;
  organization: Organization;
  membership: OrganizationMember;
}
