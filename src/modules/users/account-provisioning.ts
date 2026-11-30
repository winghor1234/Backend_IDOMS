import { IdentityConflictError } from '@/common/errors';
import { uniqueViolationFields } from '@/common/errors/trashed-conflict';

/**
 * Adding someone to a shop — the ONE decision table for all three create paths: the portal's
 * Add staff (`usersService.invite`), the console's Add member (`members.service.createMember`)
 * and the console's org-create owner step (`organizations.service.createOrg`). It used to be
 * copied into each; a pure function is what keeps the rules from drifting apart again.
 *
 *  | email already has an account | credential | outcome                                     |
 *  |------------------------------|------------|---------------------------------------------|
 *  | yes                          | invite     | JOIN that account (pending). No user column |
 *  |                              |            | is written; a different username → 409.     |
 *  | yes                          | password   | 409 — a password is never set on an         |
 *  |                              |            | existing account (they'd be locked out of   |
 *  |                              |            | every other shop they belong to).           |
 *  | no                           | password   | CREATE with that password, active at once.  |
 *  | no                           | invite     | CREATE with no password + a setup link.     |
 *
 * A requested username that another account holds → 409 `taken`. Joining is only ever by
 * EMAIL: joining by username would let one shop attach another shop's username-only staff
 * member by guessing their username.
 */

export type ProvisionCredential = 'invite' | 'password';

export interface ExistingAccount {
  id: bigint;
  username: string | null;
}

export type ProvisionPlan =
  { kind: 'join'; userId: bigint } | { kind: 'create'; withPassword: boolean };

export function planAccountProvisioning(input: {
  email: string | null;
  username: string | null;
  credential: ProvisionCredential;
  /** The account that already holds `email`, if any. */
  byEmail: ExistingAccount | null;
  /** The account that already holds `username`, if any. */
  byUsername: ExistingAccount | null;
  /** A free alternative to offer when the username is taken (computed by the caller). */
  usernameSuggestion?: string | null;
}): ProvisionPlan {
  const { email, username, credential, byEmail, byUsername } = input;

  if (byEmail) {
    if (credential === 'password') {
      throw new IdentityConflictError(
        'That email already has a NAFRI account — invite them instead, so they keep signing in with their own password',
        { field: 'email', reason: 'account_exists' },
      );
    }
    if (username && username !== byEmail.username) {
      throw new IdentityConflictError(
        'That email already has a NAFRI account with a different username — leave Username empty to invite them',
        { field: 'username', reason: 'username_mismatch' },
      );
    }
    return { kind: 'join', userId: byEmail.id };
  }

  if (username && byUsername) {
    throw new IdentityConflictError('That username is already taken', {
      field: 'username',
      reason: 'taken',
      suggestion: input.usernameSuggestion ?? null,
    });
  }
  // The schema guarantees at least one of the two; this is the backstop the DB CHECK would
  // otherwise report as an opaque 500.
  if (!email && !username) {
    throw new IdentityConflictError('Enter a username or an email', {
      field: 'username',
      reason: 'taken',
    });
  }
  return { kind: 'create', withPassword: credential === 'password' };
}

/**
 * A unique violation on `user.username` / `user.email` — a concurrent request took the value
 * between the caller's pre-check and its write — as the same 409 the table would have thrown.
 * Null for any other error, which the caller rethrows as it was.
 */
export function identityRaceError(e: unknown): IdentityConflictError | null {
  const fields = uniqueViolationFields(e);
  if (fields.includes('username')) {
    return new IdentityConflictError('That username is already taken', {
      field: 'username',
      reason: 'taken',
      suggestion: null,
    });
  }
  if (fields.includes('email')) {
    return new IdentityConflictError('That email already belongs to another account', {
      field: 'email',
      reason: 'taken',
    });
  }
  return null;
}
