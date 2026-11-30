import { BadRequestError, CredentialsNotManagedError } from '@/common/errors';

/**
 * The managed-account rule: when may a shop admin change SOMEONE ELSE'S sign-in details —
 * username, email, password, 2FA, account-wide status?
 *
 * A `User` is global: one person can belong to many shops, and their password opens all of
 * them. So an admin of shop A may only touch the credentials of accounts that are, in effect,
 * shop A's own. Everything else is managed by the person in My Account.
 *
 * Before this rule existed, "Send password reset" handed any admin a working reset link for any
 * member — including the shop OWNER and people who also belong to OTHER shops. Opening that
 * link set their global password: a takeover of the owner, or of an account in a shop the
 * admin has nothing to do with.
 */

export type CredentialsRefusal =
  'self' | 'owner' | 'platform_staff' | 'other_org' | 'peer_admin' | 'pending';

export interface CredentialsTarget {
  userId: bigint;
  isOwner: boolean;
  /** The invite has been accepted (a pending member has no password of their own yet). */
  accepted: boolean;
  isPlatformStaff: boolean;
  /** LIVE memberships across every org, this one included. */
  liveMemberships: number;
  /** The member's role grants `platform.users.manage` (they manage users themselves). */
  holdsUserManage: boolean;
}

export interface CredentialsActor {
  userId: bigint;
  isOwner: boolean;
}

/**
 * Why the actor may not manage the target's credentials, or null when they may.
 *
 * `requireAccepted` is for the PASSWORD operations (set password, reset link). A pending
 * invitee's own setup link verifies against any stored hash (`authService.acceptInvite`), so
 * an admin-set password would break the link they were sent; re-sending the invite is the
 * right tool there. Identity edits (username / email) stay allowed while pending — fixing a
 * typo before the person accepts is exactly when an admin needs it.
 */
export function credentialsRefusal(
  target: CredentialsTarget,
  actor: CredentialsActor,
  opts: { requireAccepted?: boolean } = {},
): CredentialsRefusal | null {
  if (target.userId === actor.userId) return 'self';
  if (target.isOwner) return 'owner';
  if (target.isPlatformStaff) return 'platform_staff';
  if (target.liveMemberships > 1) return 'other_org';
  // An admin resetting another admin's password is a quiet way to become them. Only the owner
  // sits above everyone who manages users.
  if (target.holdsUserManage && !actor.isOwner) return 'peer_admin';
  if (opts.requireAccepted && !target.accepted) return 'pending';
  return null;
}

const MESSAGES: Record<CredentialsRefusal, string> = {
  self: 'Manage your own sign-in details in My Account',
  owner: "Only the owner can change the owner's sign-in details",
  platform_staff: 'This account is managed by NAFRI staff',
  other_org:
    'This person also belongs to another organization, so they manage their own sign-in details',
  peer_admin: 'Only the owner can change the sign-in details of someone who manages users',
  pending: "This person hasn't accepted their invite yet — re-send the invite instead",
};

/** The error for a refusal: 403 with the reason, or 400 for a pending invitee (mirrors the console). */
export function credentialsRefusalError(
  reason: CredentialsRefusal,
): BadRequestError | CredentialsNotManagedError {
  if (reason === 'pending') return new BadRequestError(MESSAGES.pending);
  return new CredentialsNotManagedError(MESSAGES[reason], { reason });
}

export function assertCanManageCredentials(
  target: CredentialsTarget,
  actor: CredentialsActor,
  opts: { requireAccepted?: boolean } = {},
): void {
  const reason = credentialsRefusal(target, actor, opts);
  if (reason) throw credentialsRefusalError(reason);
}
