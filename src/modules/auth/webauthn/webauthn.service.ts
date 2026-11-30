import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from '@simplewebauthn/server';
import { isoBase64URL, isoUint8Array } from '@simplewebauthn/server/helpers';
import type {
  AuthenticationResponseJSON,
  AuthenticatorTransportFuture,
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
  RegistrationResponseJSON,
} from '@simplewebauthn/server';
import { AuditAction, AuditSeverity } from '@/generated/prisma/client';
import { AUDIT_ENTITY, recordAudit } from '@/common/audit';
import { UserStatus } from '@/config/constants';
import { env } from '@/config/env';
import {
  NotFoundError,
  UnauthorizedError,
  WebAuthnChallengeExpiredError,
  WebAuthnCredentialClonedError,
  WebAuthnCredentialExistsError,
  WebAuthnVerificationError,
} from '@/common/errors';
import { sha256Hex } from '@/common/utils/hash';
import { userLabel } from '@/common/utils/user-label';
import type { RequestMeta } from '@/common/utils/request-meta';
import { getSharedNow } from '@/infra/clock/clock-skew';
import { clampDeviceName, defaultDeviceName } from '@/modules/auth/webauthn/device-name';
import {
  type ChallengePurpose,
  type WebAuthnRepository,
  webauthnRepository,
} from '@/modules/auth/webauthn/webauthn.repository';
import type { WebAuthnAssertion } from '@/modules/auth/webauthn/webauthn.schema';
import type { WebAuthnCredentialView, WebAuthnVerifiedUser } from '@/modules/auth/webauthn/webauthn.types';

/**
 * WebAuthn ceremonies for biometric sign-in — Face ID, Touch ID, Windows Hello.
 *
 * This service proves WHO someone is and nothing more. It never mints a session: that
 * stays in `AuthService.issueSession`, so a passkey sign-in produces byte-for-byte the
 * same session row, token pair and refresh cookie as a password sign-in, and there is
 * exactly one place in the codebase where a session comes into existence.
 *
 * Repository injection via a default argument keeps call sites clean while letting the
 * tests run with no database at all.
 */
export class WebAuthnService {
  constructor(private readonly repo: WebAuthnRepository = webauthnRepository) {}

  // ── Enrolment ─────────────────────────────────────────────────────────────

  /**
   * Options for enrolling a new passkey on the CALLER's account. Authenticated, so the
   * identity is settled before the ceremony starts — a passkey is never the thing that
   * bootstraps an account, only an additional way into one that already exists.
   */
  async registrationOptions(userId: bigint): Promise<PublicKeyCredentialCreationOptionsJSON> {
    const user = await this.requireUser(userId);
    const existing = await this.repo.listByUser(user.id);

    const options = await generateRegistrationOptions({
      rpName: env.WEBAUTHN_RP_NAME,
      rpID: env.WEBAUTHN_RP_ID,
      // What the OS passkey picker lists the credential under: the sign-in ID the person
      // actually types, so a username-only account's passkey reads `noy.dk`, not blank.
      userName: user.username ?? user.email ?? String(user.id),
      userDisplayName: userLabel(user),
      // The user handle the authenticator stores. Our own id, so a discoverable
      // credential can name its owner without the client telling us who it thinks it is.
      userID: isoUint8Array.fromUTF8String(String(user.id)),
      // We verify nothing about the authenticator's make or model, so asking for an
      // attestation statement would collect identifying data we would only discard.
      attestationType: 'none',
      // Enrolling the same device twice yields two rows that behave identically and a
      // device list nobody can reason about. The browser raises InvalidStateError instead.
      excludeCredentials: existing.map((c) => ({
        id: c.credential_id,
        transports: c.transports as AuthenticatorTransportFuture[],
      })),
      authenticatorSelection: {
        // The built-in sensor, not a roaming key: this feature is "sign in with
        // your face", and offering a USB key here would be a different product.
        authenticatorAttachment: 'platform',
        // The biometric IS the second factor. Without this a platform authenticator may
        // assert on presence alone, and the passkey would be strictly weaker than a password.
        userVerification: 'required',
        // Preferred, not required: a discoverable credential enables the usernameless
        // sign-in we want, but demanding one makes enrolment fail outright on
        // authenticators with no room left, and a non-discoverable passkey still works
        // via `allowCredentials`.
        residentKey: 'preferred',
      },
    });

    await this.storeChallenge(options.challenge, 'REGISTRATION', user.id);
    return options;
  }

  /** Verify an attestation and persist the credential. */
  async verifyRegistration(
    userId: bigint,
    response: RegistrationResponseJSON,
    deviceName: string | undefined,
    meta: RequestMeta,
  ): Promise<WebAuthnCredentialView> {
    const user = await this.requireUser(userId);
    const challenge = await this.takeChallenge(response.response.clientDataJSON, 'REGISTRATION');
    // The challenge was minted for one account. Without this check a caller could open a
    // ceremony as themselves and redeem it against someone else's session.
    if (challenge.user_id !== user.id) throw new WebAuthnVerificationError();

    let verification: Awaited<ReturnType<typeof verifyRegistrationResponse>>;
    try {
      verification = await verifyRegistrationResponse({
        response,
        expectedChallenge: challenge.challenge,
        expectedOrigin: env.WEBAUTHN_ORIGINS,
        expectedRPID: env.WEBAUTHN_RP_ID,
        requireUserVerification: true,
      });
    } catch {
      // The library throws on every failure mode — bad signature, foreign origin, an RP
      // ID that isn't ours. All of them mean the same thing to the caller.
      throw new WebAuthnVerificationError();
    }
    if (!verification.verified) throw new WebAuthnVerificationError();

    const { credential, credentialBackedUp } = verification.registrationInfo;

    // Racy only in theory (the same device enrolling twice at once), but the unique index
    // would otherwise surface as a 500 rather than a 409 the UI can explain.
    if (await this.repo.findByCredentialId(credential.id)) {
      throw new WebAuthnCredentialExistsError();
    }

    const row = await this.repo.create({
      userId: user.id,
      credentialId: credential.id,
      publicKey: isoBase64URL.fromBuffer(credential.publicKey),
      counter: credential.counter,
      transports: credential.transports ?? [],
      deviceName: deviceName ? clampDeviceName(deviceName) : defaultDeviceName(meta),
      backedUp: credentialBackedUp,
    });

    recordAudit({
      action: AuditAction.UPDATE,
      entityType: AUDIT_ENTITY.USER,
      entityId: user.id,
      entityLabel: userLabel(user),
      organizationId: null,
      branchId: null,
      actor: { userId: user.id, name: user.name, email: user.email },
      after: { webauthn_credential_enrolled: row.device_name },
    });

    return this.toView(row);
  }

  // ── Sign-in ───────────────────────────────────────────────────────────────

  /**
   * Options for a biometric sign-in. UNAUTHENTICATED — this is the front door.
   *
   * `identifier` (a username or email) is a hint only. When it resolves we name that
   * account's credentials so a non-discoverable passkey can be offered; when it doesn't we
   * return ordinary options with an empty list, because a public endpoint that answered
   * differently for a real account than a fake one would be an account-enumeration oracle.
   */
  async authenticationOptions(identifier?: string): Promise<PublicKeyCredentialRequestOptionsJSON> {
    const credentials = identifier ? await this.repo.listBySignInId(identifier) : [];

    const options = await generateAuthenticationOptions({
      rpID: env.WEBAUTHN_RP_ID,
      // Empty means "offer any discoverable credential for this site" — the usernameless
      // path, and the one a passkey on the device's own keychain takes.
      allowCredentials: credentials.map((c) => ({
        id: c.credential_id,
        transports: c.transports as AuthenticatorTransportFuture[],
      })),
      userVerification: 'required',
    });

    await this.storeChallenge(options.challenge, 'AUTHENTICATION', null);
    return options;
  }

  /**
   * Verify an assertion and resolve it to a user. Returns the identity only — the caller
   * (`AuthService`) decides what session that earns.
   */
  async verifyAuthentication(assertion: WebAuthnAssertion): Promise<WebAuthnVerifiedUser> {
    // Browsers send `userHandle: null` when a credential has no user handle, but the
    // library's type only admits `undefined`. Normalized here, at the one boundary where
    // the wire shape meets the library, rather than by loosening either of them.
    const response: AuthenticationResponseJSON = {
      ...assertion,
      response: { ...assertion.response, userHandle: assertion.response.userHandle ?? undefined },
    };
    const challenge = await this.takeChallenge(response.response.clientDataJSON, 'AUTHENTICATION');

    const stored = await this.repo.findByCredentialId(response.id);
    // An unknown credential is not a distinct outcome from a bad signature. Saying so
    // would let anyone test whether a credential ID is registered here.
    if (!stored) throw new WebAuthnVerificationError();

    const { user } = stored;
    if (user.deleted_at || user.status !== UserStatus.ACTIVE) throw new WebAuthnVerificationError();

    // Clone detection, BEFORE handing the counter to the library, so the outcome is a
    // typed domain error and an audit trail rather than a generic verification failure.
    //
    // The `stored.counter > 0` guard is load-bearing: passkeys synced through iCloud
    // Keychain, Windows Hello or Google Password Manager report a signature counter of 0
    // forever. Rejecting `incoming <= stored` unconditionally would lock every Face ID
    // user out on their SECOND sign-in. A clone is only detectable on an authenticator
    // that actually counts.
    const incomingCounter = this.assertionCounter(response.response.authenticatorData);
    if (stored.counter > 0 && incomingCounter !== null && incomingCounter <= stored.counter) {
      this.auditClone(stored.id, user, incomingCounter);
      throw new WebAuthnCredentialClonedError();
    }

    let verification: Awaited<ReturnType<typeof verifyAuthenticationResponse>>;
    try {
      verification = await verifyAuthenticationResponse({
        response,
        expectedChallenge: challenge.challenge,
        expectedOrigin: env.WEBAUTHN_ORIGINS,
        expectedRPID: env.WEBAUTHN_RP_ID,
        requireUserVerification: true,
        credential: {
          id: stored.credential_id,
          publicKey: isoBase64URL.toBuffer(stored.public_key),
          counter: stored.counter,
          transports: stored.transports as AuthenticatorTransportFuture[],
        },
      });
    } catch {
      throw new WebAuthnVerificationError();
    }
    if (!verification.verified) throw new WebAuthnVerificationError();

    await this.repo.recordUse(stored.id, verification.authenticationInfo.newCounter);

    return {
      id: user.id,
      name: user.name,
      email: user.email,
      username: user.username,
      // Same rule as password login: the active org is the first accepted membership.
      organizationId: user.organization_members.find((m) => m.accepted_at && m.organization_id)?.organization_id ?? null,
    };
  }

  // ── Device management ─────────────────────────────────────────────────────

  async listCredentials(userId: bigint): Promise<WebAuthnCredentialView[]> {
    const rows = await this.repo.listByUser(userId);
    return rows.map((row) => this.toView(row));
  }

  /** Revoking is a hard delete — "remove this device" has to actually remove it. */
  async deleteCredential(userId: bigint, id: bigint): Promise<void> {
    const { count } = await this.repo.deleteForUser(id, userId);
    // Scoped by user_id in the query, so someone else's credential is indistinguishable
    // from one that never existed. That is the intent, not an accident.
    if (count === 0) throw new NotFoundError('Device not found');

    recordAudit({
      action: AuditAction.DELETE,
      entityType: AUDIT_ENTITY.USER,
      entityId: userId,
      entityLabel: null,
      organizationId: null,
      branchId: null,
      actor: { userId },
      after: { webauthn_credential_removed: String(id) },
    });
  }

  // ── Internals ─────────────────────────────────────────────────────────────

  /**
   * The caller, as the ceremony needs them. `authGuard` has already proven the token, so a
   * miss here means the account was deleted or deactivated mid-session — 401, not 404.
   */
  private async requireUser(
    userId: bigint,
  ): Promise<{ id: bigint; email: string | null; username: string | null; name: string | null }> {
    const user = await this.repo.findUserById(userId);
    if (!user || user.status !== UserStatus.ACTIVE) throw new UnauthorizedError('Not authenticated');
    return { id: user.id, email: user.email, username: user.username, name: user.name };
  }

  /** Mint side: keep only the hash, and only until it expires. */
  private async storeChallenge(challenge: string, purpose: ChallengePurpose, userId: bigint | null): Promise<void> {
    await this.repo.createChallenge({
      challengeHash: sha256Hex(challenge),
      purpose,
      userId,
      expiresAt: new Date(getSharedNow().getTime() + env.webauthnChallengeTtlSec * 1000),
    });
  }

  /**
   * Consume side. The challenge is read out of the client's own signed clientDataJSON and
   * used ONLY as a lookup key: a value we cannot find is a value we never issued, and the
   * delete makes it single-use. Nothing here trusts the client's copy — the signature
   * check later is what binds it to the assertion.
   */
  private async takeChallenge(
    clientDataJSON: string,
    purpose: ChallengePurpose,
  ): Promise<{ challenge: string; user_id: bigint | null }> {
    const challenge = this.challengeFromClientData(clientDataJSON);
    if (!challenge) throw new WebAuthnVerificationError();

    let row: Awaited<ReturnType<WebAuthnRepository['consumeChallenge']>>;
    try {
      row = await this.repo.consumeChallenge(sha256Hex(challenge));
    } catch {
      // Prisma P2025 — already redeemed, swept, or never ours.
      throw new WebAuthnChallengeExpiredError();
    }
    // The row was claimed by the delete above, so judging expiry and purpose afterwards
    // costs nothing and cannot race.
    if (row.expires_at.getTime() <= getSharedNow().getTime()) throw new WebAuthnChallengeExpiredError();
    // A challenge minted for enrolment must never be redeemable as a sign-in.
    if (row.purpose !== purpose) throw new WebAuthnVerificationError();

    return { challenge, user_id: row.user_id };
  }

  /** The `challenge` field of the base64url-encoded clientDataJSON, or null if unreadable. */
  private challengeFromClientData(clientDataJSON: string): string | null {
    try {
      const parsed: unknown = JSON.parse(isoBase64URL.toUTF8String(clientDataJSON));
      const challenge = (parsed as { challenge?: unknown }).challenge;
      return typeof challenge === 'string' && challenge.length > 0 ? challenge : null;
    } catch {
      return null;
    }
  }

  /**
   * Signature counter from raw authenticator data: 32 bytes of RP ID hash, 1 flag byte,
   * then a big-endian uint32. Read here rather than after verification because a clone
   * must be rejected with its own error, and `verifyAuthenticationResponse` would throw a
   * generic one first. Returns null when the buffer is too short to hold a counter — the
   * signature check downstream is what rejects that.
   */
  private assertionCounter(authenticatorData: string): number | null {
    try {
      const bytes = isoBase64URL.toBuffer(authenticatorData);
      if (bytes.length < 37) return null;
      return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(33, false);
    } catch {
      return null;
    }
  }

  /**
   * A counter regression is a security event, so it is recorded. The credential is
   * deliberately NOT deleted: replaying one stale assertion would then be enough to strip
   * a legitimate user of their passkey. The real authenticator's counter is already ahead
   * of the stored value, so it keeps working while the replay keeps failing.
   */
  private auditClone(
    credentialId: bigint,
    user: { id: bigint; name: string | null; email: string | null; username?: string | null },
    incomingCounter: number,
  ): void {
    recordAudit({
      action: AuditAction.LOGIN_FAILED,
      entityType: AUDIT_ENTITY.SESSION,
      entityId: null,
      entityLabel: userLabel(user),
      organizationId: null,
      branchId: null,
      actor: { userId: user.id, name: user.name, email: user.email },
      after: {
        method: 'WEBAUTHN',
        reason: 'counter_regression',
        credential_id: String(credentialId),
        counter: incomingCounter,
      },
      severity: AuditSeverity.WARNING,
    });
  }

  private toView(row: {
    id: bigint;
    device_name: string;
    transports: string[];
    backed_up: boolean;
    created_at: Date;
    last_used_at: Date | null;
  }): WebAuthnCredentialView {
    return {
      id: String(row.id),
      device_name: row.device_name,
      transports: row.transports as AuthenticatorTransportFuture[],
      backed_up: row.backed_up,
      created_at: row.created_at.toISOString(),
      last_used_at: row.last_used_at?.toISOString() ?? null,
    };
  }
}

export const webauthnService = new WebAuthnService();
