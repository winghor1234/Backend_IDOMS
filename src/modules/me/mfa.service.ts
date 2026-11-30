import { randomInt } from 'node:crypto';
import { AuditSeverity, type User } from '@/generated/prisma/client';
import { BadRequestError, ConflictError, NotFoundError, UnauthorizedError } from '@/common/errors';
import { sha256Hex } from '@/common/utils/hash';
import { verifyPassword } from '@/common/utils/password';
import { openSecret, sealSecret } from '@/common/utils/secret-box';
import { buildOtpauthUri, generateTotpSecret, verifyTotp } from '@/common/utils/totp';
import { recordSelfAudit } from '@/modules/me/me.audit';
import { meRepository } from '@/modules/me/me.repository';
import type { MfaEnrollView, MfaStatusView } from '@/modules/me/me.types';

/** Shown in the authenticator app as the account issuer (matches the portal brand). */
const MFA_ISSUER = 'NAFRI';
const RECOVERY_CODE_COUNT = 10;
/** No 0/1/I/L/O — unambiguous when read off a screen and typed back in. */
const RECOVERY_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

function generateRecoveryCode(): string {
  const group = (): string =>
    Array.from({ length: 5 }, () => RECOVERY_ALPHABET[randomInt(RECOVERY_ALPHABET.length)]).join('');
  return `${group()}-${group()}`;
}

/** Case/format-insensitive: users may type `abcde-fghjk`, `ABCDEFGHJK`, etc. */
function hashRecoveryCode(code: string): string {
  return sha256Hex(code.toUpperCase().replace(/[^A-Z0-9]/g, ''));
}

/**
 * TOTP two-factor auth for the self-service /me surface, plus the login-time
 * verification the two-step sign-in flow calls. The TOTP secret is sealed at rest
 * (secret-box.ts) and recovery codes are stored only as hashes — plaintext for either
 * is returned exactly once, at enrollment / regeneration.
 *
 * Constructed with its repository (like MeService) so the unit tests run against a fake
 * with no database.
 */
export class MfaService {
  constructor(private readonly repo = meRepository) {}

  async getStatus(userId: bigint): Promise<MfaStatusView> {
    const user = await this.repo.findUserById(userId);
    if (!user) throw new NotFoundError('User not found');
    return {
      enabled: user.mfa_enabled,
      verified_at: user.mfa_verified_at?.toISOString() ?? null,
      last_used_at: user.mfa_last_used_at?.toISOString() ?? null,
      recovery_codes_remaining: user.mfa_enabled ? await this.repo.countUnusedRecoveryCodes(userId) : 0,
    };
  }

  /**
   * Begin enrollment: mint a fresh secret + recovery codes and return them ONCE. 2FA
   * is not yet active — `verify` (proving the user scanned the secret) flips it on. Both
   * the sealed secret and the code hashes are stored now so the codes shown here stay
   * valid after verification. Re-enrolling while already enabled is refused; disable first.
   */
  async enroll(userId: bigint): Promise<MfaEnrollView> {
    const user = await this.repo.findUserById(userId);
    if (!user) throw new NotFoundError('User not found');
    if (user.mfa_enabled) throw new ConflictError('Two-factor authentication is already enabled');

    const secret = generateTotpSecret();
    const recoveryCodes = Array.from({ length: RECOVERY_CODE_COUNT }, generateRecoveryCode);
    await this.repo.updateUser(userId, { mfa_secret: sealSecret(secret), mfa_verified_at: null });
    await this.repo.replaceRecoveryCodes(userId, recoveryCodes.map(hashRecoveryCode));

    return {
      secret,
      // What the authenticator app lists this entry as: the sign-in ID they type.
      otpauth_uri: buildOtpauthUri({
        secret,
        accountName: user.username ?? user.email ?? String(user.id),
        issuer: MFA_ISSUER,
      }),
      recovery_codes: recoveryCodes,
    };
  }

  /**
   * Confirm the enrolled secret with a live code and turn 2FA on. `orgId` is the org the
   * caller is signed in to, for the audit row.
   */
  async verify(userId: bigint, orgId: bigint | null, code: string): Promise<MfaStatusView> {
    const user = await this.repo.findUserById(userId);
    if (!user) throw new NotFoundError('User not found');
    if (!user.mfa_secret) throw new BadRequestError('Start two-factor setup before entering a code');
    if (!verifyTotp(openSecret(user.mfa_secret), code)) {
      throw new BadRequestError("That code isn't valid. Check your authenticator app and try again.");
    }
    const now = new Date();
    await this.repo.updateUser(userId, {
      mfa_enabled: true,
      mfa_verified_at: user.mfa_verified_at ?? now,
      mfa_last_used_at: now,
    });
    // Only when this switched it ON: confirming a code on an enabled account changes nothing.
    if (!user.mfa_enabled) {
      recordSelfAudit({
        user,
        organizationId: orgId,
        before: { mfa_enabled: false },
        after: { mfa_enabled: true },
      });
    }
    return this.getStatus(userId);
  }

  /** Turn 2FA off (password re-proves identity). Clears the secret and every recovery code. */
  async disable(userId: bigint, orgId: bigint | null, password: string): Promise<void> {
    const user = await this.repo.findUserById(userId);
    if (!user) throw new NotFoundError('User not found');
    await this.assertPassword(user, password);
    await this.repo.updateUser(userId, {
      mfa_enabled: false,
      mfa_secret: null,
      mfa_verified_at: null,
      mfa_last_used_at: null,
    });
    await this.repo.deleteRecoveryCodes(userId);
    // Only when it was ON: clearing a half-finished enrollment switches nothing off.
    if (user.mfa_enabled) {
      recordSelfAudit({
        user,
        organizationId: orgId,
        before: { mfa_enabled: true },
        after: { mfa_enabled: false },
        // Flagged, where switching it on is not: it weakens the account, and it is what whoever
        // took an account over would do next — the thing an owner most needs surfaced.
        severity: AuditSeverity.WARNING,
      });
    }
  }

  /**
   * Issue a fresh batch of recovery codes, invalidating the old set. Returns them once.
   * Recorded as `codes_regenerated` (a count, not the codes themselves — no key here may
   * be named `recovery_codes`, or the redactor would blank the very fact recorded).
   */
  async regenerateRecoveryCodes(userId: bigint, orgId: bigint | null, password: string): Promise<string[]> {
    const user = await this.repo.findUserById(userId);
    if (!user) throw new NotFoundError('User not found');
    if (!user.mfa_enabled) throw new BadRequestError('Enable two-factor authentication first');
    await this.assertPassword(user, password);
    const recoveryCodes = Array.from({ length: RECOVERY_CODE_COUNT }, generateRecoveryCode);
    await this.repo.replaceRecoveryCodes(userId, recoveryCodes.map(hashRecoveryCode));
    recordSelfAudit({
      user,
      organizationId: orgId,
      after: { action: 'recovery_codes_regenerated', codes_regenerated: recoveryCodes.length },
    });
    return recoveryCodes;
  }

  /**
   * Login-time check: accept a current TOTP code OR an unused recovery code (consumed on
   * use). Returns the user on success and throws on any failure. Called only by the
   * two-step sign-in flow — never mounted as its own route.
   *
   * `method` is reported back so the Session records HOW the second factor was
   * satisfied: a sign-in that burned a recovery code is worth recognizing later, since
   * it means someone did not have the authenticator to hand.
   */
  async verifyLoginCode(userId: bigint, code: string): Promise<{ user: User; method: 'MFA_TOTP' | 'RECOVERY_CODE' }> {
    const user = await this.repo.findUserById(userId);
    if (!user || !user.mfa_enabled || !user.mfa_secret) {
      throw new UnauthorizedError('Two-factor authentication is not set up');
    }
    const trimmed = code.trim();
    const passedTotp = verifyTotp(openSecret(user.mfa_secret), trimmed);
    const consumedRecovery = passedTotp ? false : await this.repo.consumeRecoveryCode(userId, hashRecoveryCode(trimmed));
    if (!passedTotp && !consumedRecovery) {
      throw new UnauthorizedError('Invalid authentication code');
    }
    await this.repo.updateUser(userId, { mfa_last_used_at: new Date() });
    return { user, method: passedTotp ? 'MFA_TOTP' : 'RECOVERY_CODE' };
  }

  private async assertPassword(user: User, password: string): Promise<void> {
    if (!user.password_hash) throw new BadRequestError('This account has no password set');
    if (!(await verifyPassword(password, user.password_hash))) {
      throw new UnauthorizedError('Current password is incorrect');
    }
  }
}

export const mfaService = new MfaService();
