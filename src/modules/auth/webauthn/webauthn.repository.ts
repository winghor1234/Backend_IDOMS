import { BaseRepository } from '@/infra/prisma';
import { parseSignInId } from '@/common/validation/username';

/** The two ceremonies a challenge can belong to. Checked on consume, never inferred. */
export type ChallengePurpose = 'REGISTRATION' | 'AUTHENTICATION';

/** Data access for registered passkeys and in-flight WebAuthn ceremonies. */
export class WebAuthnRepository extends BaseRepository {
  // ── Credentials ───────────────────────────────────────────────────────────

  /**
   * The enrolling user. A registration ceremony has to put a name and a sign-in ID (username
   * or email) in front of the person at the OS prompt, and the access token carries neither.
   */
  findUserById(id: bigint) {
    return this.db.user.findFirst({
      where: { id, ...this.notDeleted },
      select: { id: true, name: true, email: true, username: true, status: true },
    });
  }

  /** Newest first — the list the user sees in Security, and the enrolment exclude-list. */
  listByUser(userId: bigint) {
    return this.db.webAuthnCredential.findMany({
      where: { user_id: userId },
      orderBy: { created_at: 'desc' },
    });
  }

  /**
   * Credentials for a sign-in ID (username or email — see `parseSignInId`), for the
   * `allowCredentials` hint on the sign-in screen. Returns an empty list for an unknown or
   * deleted account rather than throwing — the endpoint that calls this is public, and a
   * distinguishable "no such user" would turn it into an account-enumeration oracle.
   */
  listBySignInId(raw: string) {
    const id = parseSignInId(raw);
    if (!id) return Promise.resolve([]);
    const user = id.kind === 'email' ? { email: id.value } : { username: id.value };
    return this.db.webAuthnCredential.findMany({
      where: { user: { ...user, deleted_at: null } },
      orderBy: { created_at: 'desc' },
    });
  }

  /**
   * Resolve an assertion to its credential. Deliberately NOT scoped by user: a
   * discoverable-credential sign-in has no claimed identity yet, so the credential is
   * what NAMES the user. The row carries `user_id`, which is why that is safe.
   */
  findByCredentialId(credentialId: string) {
    return this.db.webAuthnCredential.findUnique({
      where: { credential_id: credentialId },
      include: {
        user: {
          select: {
            id: true,
            name: true,
            email: true,
            username: true,
            status: true,
            deleted_at: true,
            organization_members: {
              where: { deleted_at: null },
              select: { organization_id: true, accepted_at: true },
            },
          },
        },
      },
    });
  }

  create(data: {
    userId: bigint;
    credentialId: string;
    publicKey: string;
    counter: number;
    transports: string[];
    deviceName: string;
    backedUp: boolean;
  }) {
    return this.db.webAuthnCredential.create({
      data: {
        user_id: data.userId,
        credential_id: data.credentialId,
        public_key: data.publicKey,
        counter: data.counter,
        transports: data.transports,
        device_name: data.deviceName,
        backed_up: data.backedUp,
      },
    });
  }

  /** Called after every accepted assertion, so "last used" and clone detection stay live. */
  recordUse(id: bigint, counter: number) {
    return this.db.webAuthnCredential.update({
      where: { id },
      data: { counter, last_used_at: new Date() },
    });
  }

  /**
   * Scoped by `user_id` as well as `id`: this is the whole authorization check for
   * "remove this device", so one signed-in user can never revoke another's passkey.
   * Returns the delete count rather than throwing, letting the service 404 uniformly.
   */
  deleteForUser(id: bigint, userId: bigint) {
    return this.db.webAuthnCredential.deleteMany({ where: { id, user_id: userId } });
  }

  // ── Challenges ────────────────────────────────────────────────────────────

  createChallenge(data: {
    challengeHash: string;
    purpose: ChallengePurpose;
    userId: bigint | null;
    expiresAt: Date;
  }) {
    return this.db.webAuthnChallenge.create({
      data: {
        challenge_hash: data.challengeHash,
        purpose: data.purpose,
        user_id: data.userId,
        expires_at: data.expiresAt,
      },
    });
  }

  /**
   * Take a challenge, atomically. `delete` on a unique column returns the deleted row and
   * throws P2025 when there is nothing to delete, so two concurrent redemptions of one
   * challenge cannot both win — that single-row delete IS the replay defence. Expiry and
   * purpose are judged by the caller on the returned row, after it has been claimed.
   */
  consumeChallenge(challengeHash: string) {
    return this.db.webAuthnChallenge.delete({ where: { challenge_hash: challengeHash } });
  }

  /** Sweeper. Idempotent, so every replica may run it concurrently. */
  deleteExpiredChallenges(now: Date) {
    return this.db.webAuthnChallenge.deleteMany({ where: { expires_at: { lt: now } } });
  }
}

export const webauthnRepository = new WebAuthnRepository();
