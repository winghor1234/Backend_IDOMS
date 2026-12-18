import { AuditAction, AuditSeverity, Prisma } from '@/generated/prisma/client';
import { userLabel } from '@/common/utils/user-label';
import { AUDIT_ENTITY, recordAudit } from '@/common/audit';
import { env } from '@/config/env';
import { UserStatus } from '@/config/constants';
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  SessionRevokedError,
  UnauthorizedError,
} from '@/common/errors';
import { burnPasswordCheck, hashPassword, verifyPassword } from '@/common/utils/password';
import { sha256Hex } from '@/common/utils/hash';
import {
  refreshTokenTtlSec,
  signAccessToken,
  signMfaChallengeToken,
  signRefreshToken,
  verifyMfaChallengeToken,
  verifyRefreshToken,
} from '@/common/utils/token';
import { buildResetUrl } from '@/infra/notify/links/reset-link';
import { sendPasswordReset as sendPasswordResetMail } from '@/infra/notify/notify.email';
import { hashOpaqueToken } from '@/access/tokens';
import type { LoginMethod } from '@/common/utils/request-meta';
import { issueResetGrant, SELF_RESET_TTL_SEC } from '@/modules/auth/password-reset';
import { type WebAuthnService, webauthnService } from '@/modules/auth/webauthn/webauthn.service';
import { authRepository, type AuthRepository } from '@/modules/auth/auth.repository';
import { withTransaction } from '@/infra/prisma';
import { usersRepository } from '@/modules/users/users.repository';
import { mfaService } from '@/modules/me/mfa.service';
import type {
  AcceptedInvite,
  IssuedPlatformTokens,
  IssuedTokens,
  LoginOutcome,
  RequestMeta,
  SessionResponse,
} from '@/modules/auth/auth.types';
import type {
  AcceptInviteInput,
  ForgotPasswordInput,
  LoginInput,
  LoginMfaInput,
  RegisterInput,
  ResetPasswordInput,
} from '@/modules/auth/auth.schema';
import type { WebAuthnLoginVerifyInput } from '@/modules/auth/webauthn/webauthn.schema';

/**
 * Auth business logic. Refresh tokens are STATEFUL: every login/register persists a
 * Session, the refresh token carries its `session_id`, and refresh/logout/logout-all
 * validate & revoke via that row. We do NOT rotate the token STRING on refresh — the
 * SPA reuses its stored refresh token and only reads the new access token, so
 * rotation would break it (documented trade-off). We DO bind the session to a hash
 * of its refresh token (`refresh_token_hash`) and verify it on refresh, giving
 * revocation + token-binding without breaking the client.
 */
export class AuthService {
  constructor(
    private readonly repo: AuthRepository = authRepository,
    /**
     * Biometric sign-in lives in its own service because the WebAuthn ceremony has nothing
     * to do with sessions — it answers "who is this", and `issueSession` below answers
     * "what does that earn". Injected so the ceremony is testable without a database.
     */
    private readonly webauthn: WebAuthnService = webauthnService,
  ) {}

  /**
   * How long this sign-in's session should live, from the caller's "Keep me signed in".
   *
   * The `undefined` branch is the whole point of the three-state design: a client built
   * before the checkbox sends no field, and must keep the lifetime it has always had. If this
   * ever grows a `?? false`, every such client silently drops to the short window.
   */
  private refreshTtlFor(rememberMe: boolean | undefined): number {
    if (rememberMe === undefined) return env.refreshTtlSec;
    return rememberMe ? env.rememberTtlSec : env.shortTtlSec;
  }

  private refreshExpiry(ttlSec: number): Date {
    return new Date(Date.now() + ttlSec * 1000);
  }

  /**
   * Create the Session, mint tokens bound to it, and record the token hash. The device
   * snapshot in `meta` is written ONCE, here — a session's "signed in from" must stay
   * the sign-in truth even after the device roams (see `touchSessionActivity`).
   */
  private async issueSession(
    user: { id: bigint; name?: string | null; username?: string | null; email?: string | null },
    organizationId: bigint | null,
    meta: RequestMeta,
    loginMethod: LoginMethod,
    rememberMe?: boolean,
  ): Promise<IssuedTokens> {
    const userId = user.id;
    // ONE ttl feeds all three deadlines — the session row, the refresh JWT's `exp`, and the
    // cookie's Max-Age. They are enforced independently, so the shortest would otherwise win
    // and a per-login lifetime would only ever be as long as whichever one was forgotten.
    const ttlSec = this.refreshTtlFor(rememberMe);
    const session = await this.repo.createSession({
      userId,
      organizationId,
      expiresAt: this.refreshExpiry(ttlSec),
      meta,
      loginMethod,
    });
    const refreshToken = signRefreshToken(userId, session.id, ttlSec);
    await this.repo.bindSessionToken(session.id, sha256Hex(refreshToken));

    // Every successful sign-in funnels through here — password, MFA, register, platform,
    // invite — so recording it here is what makes "Signed in" a filter that can actually
    // match a row. It had no call site anywhere, so the option existed and never matched.
    //
    // Written AFTER the session exists and the tokens are minted: this only reports an
    // outcome that has already been decided, and `recordAudit` never throws, so it cannot
    // turn a successful sign-in into a failed one.
    //
    // `actor` is supplied because there is no `authContext` yet — the caller is anonymous
    // until this moment — and `organizationId` because the recorder normally reads that off
    // the auth context too.
    recordAudit({
      action: AuditAction.LOGIN,
      entityType: AUDIT_ENTITY.SESSION,
      entityId: session.id,
      entityLabel: userLabel(user) || null,
      organizationId,
      branchId: null,
      // A username-only account has no name to show and no email to fall back on.
      actor: {
        userId,
        name: user.name?.trim() || user.username || null,
        email: user.email,
        sessionId: session.id,
      },
      after: { method: loginMethod },
    });

    return {
      accessToken: signAccessToken(userId, organizationId, session.id),
      refreshToken,
      expiresIn: env.accessTtlSec,
      // `false` means "this desk is shared" — the cookie must die with the browser, so it is
      // issued with no Max-Age at all rather than with a short one.
      cookieMaxAgeMs: rememberMe === false ? null : ttlSec * 1000,
    };
  }

  async register(input: RegisterInput, meta: RequestMeta): Promise<IssuedTokens & { userId: bigint; email: string }> {
    const email = input.email.trim().toLowerCase();
    const passwordHash = await hashPassword(input.password);
    let user;
    try {
      user = await this.repo.createUser({
        email,
        password_hash: passwordHash,
        name: input.display_name ?? null,
        status: UserStatus.ACTIVE,
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new ConflictError('Email already in use');
      }
      throw err;
    }
    // Fresh registrations have no org yet (org_id stays null until they create/join one).
    const tokens = await this.issueSession(user, null, meta, 'REGISTER');
    return { ...tokens, userId: user.id, email };
  }

  /**
   * Verify credentials and active status. Shared by `login` and `platformLogin`.
   *
   * `identifier` is an email or a username (`findUserBySignInId` tells them apart by "@").
   * When it matches no account — or one with no password yet — a real bcrypt comparison is
   * still spent (`burnPasswordCheck`), so "no such username" costs the same time as "wrong
   * password". Usernames are short and guessable in a way email addresses are not; without
   * that the response time alone would say which ones exist.
   */
  private async authenticate(input: LoginInput) {
    const identifier = input.identifier.trim().toLowerCase();
    const user = await this.repo.findUserBySignInId(identifier);
    const passwordOk = user?.password_hash
      ? await verifyPassword(input.password, user.password_hash)
      : await burnPasswordCheck(input.password);
    if (!user || !passwordOk) {
      // A failed sign-in is worth recording — repeated ones against a real account are the
      // signal an owner most needs. `organizationId` is deliberately the KNOWN user's org and
      // null otherwise: an unknown email belongs to no org, so nothing is written into an
      // org's history for an address that was merely guessed at it. The attempted address is
      // in `after` rather than the label so it reads as a datum, not a record that exists.
      //
      // The RESPONSE is untouched — same message, same status, whether or not the account
      // exists — so this adds no enumeration channel the caller can observe.
      recordAudit({
        action: AuditAction.LOGIN_FAILED,
        entityType: AUDIT_ENTITY.SESSION,
        entityId: null,
        // The attempted sign-in ID (email or username). `sentence.LOGIN_FAILED` reads "A
        // sign-in as {{record}} failed", and without a label `{{record}}` falls back to the
        // entity type name — "A sign-in as Sign-in failed". Safe to show: a row for an ID that
        // matched no account carries a null `organization_id`, so no org can see it.
        entityLabel: identifier,
        organizationId: user ? this.activeOrgId(user) : null,
        branchId: null,
        actor: user ? { userId: user.id, name: user.name ?? user.username, email: user.email } : null,
        after: { identifier, reason: 'invalid_credentials' },
      });
      throw new UnauthorizedError('Invalid username/email or password');
    }
    if (user.status !== UserStatus.ACTIVE) {
      recordAudit({
        action: AuditAction.LOGIN_FAILED,
        entityType: AUDIT_ENTITY.SESSION,
        entityId: null,
        entityLabel: identifier,
        organizationId: this.activeOrgId(user),
        branchId: null,
        actor: { userId: user.id, name: user.name ?? user.username, email: user.email },
        after: { identifier, reason: 'user_inactive' },
      });
      throw new ForbiddenError('User is inactive');
    }
    return user;
  }

  /** Active org = first accepted membership (or null → user must pick one later). */
  private activeOrgId(user: { organization_members: { accepted_at: Date | null; organization_id: bigint | null }[] }) {
    return user.organization_members.find((m) => m.accepted_at && m.organization_id)?.organization_id ?? null;
  }

  async login(input: LoginInput, meta: RequestMeta): Promise<LoginOutcome> {
    const user = await this.authenticate(input);
    if (user.mfa_enabled) {
      return {
        mfaRequired: true,
        challenge: {
          mfaToken: signMfaChallengeToken(user.id, this.activeOrgId(user), 'user', input.remember_me),
        },
      };
    }
    const tokens = await this.issueSession(user, this.activeOrgId(user), meta, 'PASSWORD', input.remember_me);
    await this.repo.touchLastLogin(user.id);
    return { mfaRequired: false, tokens };
  }

  /**
   * Second step of a 2FA sign-in. The challenge token proves the password step
   * already passed; a valid TOTP or recovery code (verified + consumed by mfaService)
   * then unlocks a real session. The active org is replayed from the challenge, so the
   * result matches a direct login.
   */
  async loginMfa(input: LoginMfaInput, meta: RequestMeta): Promise<IssuedTokens> {
    const payload = verifyMfaChallengeToken(input.mfa_token);
    if (payload.scope !== 'user') throw new UnauthorizedError('Invalid or expired token');
    const { user, method } = await mfaService.verifyLoginCode(payload.sub, input.code);
    if (user.status !== UserStatus.ACTIVE) throw new ForbiddenError('User is inactive');
    // `remember` was decided at the password step and replayed here, so a 2FA sign-in lands on
    // the same lifetime a one-step sign-in would have.
    const tokens = await this.issueSession(user, payload.org_id ?? null, meta, method, payload.remember);
    await this.repo.touchLastLogin(user.id);
    return tokens;
  }

  /**
   * Biometric sign-in. The passkey replaces the PASSWORD step and nothing else: the
   * assertion is verified, and the resulting identity goes through the same
   * `issueSession` every other sign-in uses, so the session row, the token pair and the
   * refresh cookie are indistinguishable from a password login apart from `login_method`.
   *
   * Note this deliberately does NOT branch on `mfa_enabled`. A platform authenticator
   * asserting under `userVerification: 'required'` already proves two factors — the
   * device is possessed and the person unlocked it with a biometric or PIN — so asking
   * for a TOTP code afterwards would add a step without adding a factor. The session is
   * tagged WEBAUTHN so sign-in history still says exactly how the door was opened.
   */
  async webauthnLogin(input: WebAuthnLoginVerifyInput, meta: RequestMeta): Promise<IssuedTokens> {
    const user = await this.webauthn.verifyAuthentication(input.response);
    const tokens = await this.issueSession(user, user.organizationId, meta, 'WEBAUTHN', input.remember_me);
    await this.repo.touchLastLogin(user.id);
    return tokens;
  }

  /**
   * Staff-only login for the platform operations console. Same credentials as `login`,
   * but a non-staff user is refused a token instead of receiving one that 403s on every
   * /platform/* route — the console can then say "not a staff account" at sign-in rather
   * than after a redirect to a dashboard it cannot load.
   *
   * Returns the staff identity alongside the tokens so the console can render the
   * signed-in user without a second round-trip.
   */
  async platformLogin(input: LoginInput, meta: RequestMeta): Promise<LoginOutcome<IssuedPlatformTokens>> {
    const user = await this.authenticate(input);
    if (!user.is_platform_staff) {
      throw new ForbiddenError('Platform staff access required');
    }
    if (user.mfa_enabled) {
      return {
        mfaRequired: true,
        challenge: {
          mfaToken: signMfaChallengeToken(user.id, this.activeOrgId(user), 'platform', input.remember_me),
        },
      };
    }
    const tokens = await this.issueSession(user, this.activeOrgId(user), meta, 'PLATFORM', input.remember_me);
    await this.repo.touchLastLogin(user.id);
    return { mfaRequired: false, tokens: this.withStaffIdentity(tokens, user) };
  }

  /** Second step of a staff 2FA sign-in — the platform-scoped mirror of `loginMfa`. */
  async platformLoginMfa(input: LoginMfaInput, meta: RequestMeta): Promise<IssuedPlatformTokens> {
    const payload = verifyMfaChallengeToken(input.mfa_token);
    if (payload.scope !== 'platform') throw new UnauthorizedError('Invalid or expired token');
    const { user, method } = await mfaService.verifyLoginCode(payload.sub, input.code);
    if (user.status !== UserStatus.ACTIVE) throw new ForbiddenError('User is inactive');
    if (!user.is_platform_staff) throw new ForbiddenError('Platform staff access required');
    const tokens = await this.issueSession(user, payload.org_id ?? null, meta, method, payload.remember);
    await this.repo.touchLastLogin(user.id);
    return this.withStaffIdentity(tokens, user);
  }

  private withStaffIdentity(
    tokens: IssuedTokens,
    user: {
      id: bigint;
      email: string | null;
      username: string | null;
      name: string | null;
      platform_staff_role: string | null;
    },
  ): IssuedPlatformTokens {
    return {
      ...tokens,
      userId: user.id,
      email: user.email,
      username: user.username,
      name: user.name,
      platformStaffRole: user.platform_staff_role,
    };
  }

  /**
   * Mint a fresh access token for a live session. `meta` is optional and purely for the
   * activity trail: refresh runs every access-token lifetime, which makes it the one
   * reliable heartbeat we get, so it is where "last active / last seen from" is kept
   * honest. A refresh arriving from a different browser than the one that signed in is
   * flagged suspicious — see `touchSessionActivity`.
   */
  async refresh(token: string, meta?: RequestMeta): Promise<{ accessToken: string; expiresIn: number }> {
    const payload = verifyRefreshToken(token);
    const session = await this.repo.findSessionById(payload.session_id);

    if (!session) throw new UnauthorizedError('Invalid or expired session');
    // A REVOKED session is reported distinctly: the SPA reaches this path right after a
    // request was refused, and "someone signed this device out" is a different message —
    // and a different user reaction — from "your session timed out".
    if (session.revoked_at) throw new SessionRevokedError();
    if (!session.expires_at || session.expires_at.getTime() < Date.now()) {
      if (!session.revoked_at) await this.repo.revokeSession(session.id, 'EXPIRED');
      throw new UnauthorizedError('Invalid or expired session');
    }
    if (!session.user || session.user.status !== UserStatus.ACTIVE) {
      throw new ForbiddenError('User is inactive');
    }
    // Token-binding: reject a token that doesn't match the one this session was
    // issued for. Skipped when the hash is null (e.g. a session created by the
    // FastAPI reference, which doesn't populate it) for shared-DB compatibility.
    if (session.refresh_token_hash && session.refresh_token_hash !== sha256Hex(token)) {
      throw new UnauthorizedError('Invalid or expired session');
    }

    // The session's own window, read back off the token that was just verified — see
    // `refreshTokenTtlSec`. Without this the slide below would reset every session to the
    // global default and undo the caller's "keep me signed in" choice.
    if (meta) await this.touchActivity(session, meta, refreshTokenTtlSec(payload));

    return {
      accessToken: signAccessToken(session.user.id, session.organization_id, session.id),
      expiresIn: env.accessTtlSec,
    };
  }

  /**
   * Record that a session is still alive and where it is being used from. Deliberately
   * best-effort: the token is already valid at this point, so a failed activity write
   * must never cost the user their refresh. Compares against the sign-in User-Agent —
   * a match on device but a change of network is normal life; a change of device is not.
   *
   * `created_at` rides along so the repo can cap the sliding `expires_at` at
   * `created_at + SESSION_ABSOLUTE_MAX_DAYS` — it's already on the `session` row this
   * method is called with (`findSessionById` selects every column), so this is just
   * widening the destructure, not an extra query.
   */
  private async touchActivity(
    session: { id: bigint; user_agent: string | null; is_suspicious: boolean; created_at: Date },
    meta: RequestMeta,
    ttlSec?: number,
  ): Promise<void> {
    const movedDevice =
      !session.is_suspicious && !!session.user_agent && !!meta.userAgent && session.user_agent !== meta.userAgent;
    await this.repo
      .touchSessionActivity(
        session.id,
        new Date(),
        { ipAddress: meta.ipAddress, userAgent: meta.userAgent },
        movedDevice,
        session.created_at,
        ttlSec,
      )
      .catch(() => undefined);
  }

  /** Lenient: revokes the token's session if decodable; always succeeds. */
  async logout(token: string | null): Promise<void> {
    if (!token) return;
    try {
      const payload = verifyRefreshToken(token);
      const session = await this.repo.revokeSession(payload.session_id, 'LOGOUT');
      // `/logout` carries no `authGuard` — it identifies the caller by the refresh token
      // alone — so the actor comes from the revoked session rather than the request, the
      // same way sign-in supplies it. The row is only written for a session that really
      // was revoked; an undecodable token falls through to the catch and records nothing.
      recordAudit({
        action: AuditAction.LOGOUT,
        entityType: AUDIT_ENTITY.SESSION,
        entityId: session.id,
        organizationId: session.organization_id,
        branchId: null,
        actor: { userId: session.user_id, sessionId: session.id },
      });
    } catch {
      // Invalid/expired token → nothing to revoke; the cookie is cleared anyway.
    }
  }

  /**
   * Sign the caller out on every device, this one included. `orgId` is the org they are signed
   * in to (the token's `org_id`): the org whose Activity the audit row is recorded in.
   */
  async logoutAll(userId: bigint, orgId: bigint | null): Promise<number> {
    const { count } = await this.repo.revokeAllForUser(userId, 'LOGOUT_ALL');
    // Signing every device out is a security action worth surfacing. The route runs `authGuard`
    // alone, so no org context is loaded, and on its own the recorder reads "signed in, no org
    // context" as platform staff: a nameless staff action in no org's Activity. So, as on the
    // `/me` routes (`me.audit.ts`), both halves are said here. `actor` names the signed-in user,
    // which the recorder honours only because it IS them, and `organizationId` is the token's org.
    //
    // The sessions are already revoked: a failed lookup costs the row its name, never the request.
    const user = await this.repo.findUserById(userId).catch(() => null);
    recordAudit({
      action: AuditAction.LOGOUT,
      entityType: AUDIT_ENTITY.SESSION,
      entityId: null,
      organizationId: orgId,
      branchId: null,
      severity: AuditSeverity.NOTICE,
      // The username stands in for a missing name, as it does for every other actor.
      actor: { userId, name: user?.name?.trim() || user?.username, email: user?.email },
      after: { sessions_revoked: count, scope: 'all_devices' },
    });
    return count;
  }

  /**
   * `identifier` is a username or an email. Never reveals whether the account exists, or
   * whether it has an email to send to (no account-enumeration leak) — that property comes
   * from the early `return` below, not from swallowing errors, so it holds regardless of
   * whether the send below is queued or thrown.
   *
   * An account with NO email simply gets nothing: the reset link is the only thing that
   * needs an inbox, and its admin resets it instead (Staff → Set password). The SPAs say so
   * in static copy on every reply, never conditionally. A deactivated account is skipped
   * too — its link would only 403 at redemption (`resetPassword`).
   */
  async forgotPassword(input: ForgotPasswordInput): Promise<void> {
    const user = await this.repo.findUserBySignInId(input.identifier);
    if (!user?.email || user.status !== UserStatus.ACTIVE) return;
    const email = user.email;
    const grant = issueResetGrant(SELF_RESET_TTL_SEC);
    // Platform staff land on the staff console's own /reset-password, not the tenant app —
    // see buildResetUrl's docblock. Every other user is an org member either way.
    const resetUrl = buildResetUrl(grant.token, user.is_platform_staff ? env.PLATFORM_WEB_URL : undefined);
    // The grant write and the outbox row commit together: if the send fails to enqueue,
    // the grant never existed either, so the caller can safely retry the same email.
    await withTransaction(async (tx, { afterCommit }) => {
      await this.repo.withDb(tx).setPasswordResetGrant(user.id, grant.hash, grant.expiresAt);
      // No org in scope here — `resolveLocale` finds one via the user's membership.
      await sendPasswordResetMail(
        { to: email, resetUrl, expiresAt: grant.expiresAt, userId: user.id },
        { tx, afterCommit },
      );
    });
  }

  /**
   * Consume a single-use reset grant (POST /auth/reset-password).
   *
   * The token IS the credential, so every way it can fail to resolve — forged, expired,
   * already used, or belonging to a deleted account — collapses into ONE 400 with one
   * message; anything more specific is an existence oracle. The write is a
   * compare-and-swap (see `consumePasswordReset`), so a replayed link loses to the row
   * whose hash is already null and gets the same 400 as a forged one.
   */
  async resetPassword(input: ResetPasswordInput): Promise<void> {
    const hash = hashOpaqueToken(input.token);
    const user = await this.repo.findByPasswordResetTokenHash(hash);
    const expiresAt = user?.password_reset_expires_at;
    if (!user || user.deleted_at || !expiresAt || expiresAt.getTime() < Date.now()) {
      throw new BadRequestError('Invalid or expired reset token');
    }
    // A deactivated or suspended member must not be able to let themselves back in.
    if (user.status !== UserStatus.ACTIVE) throw new ForbiddenError('This account is not active');

    const passwordHash = await hashPassword(input.new_password);
    const { count } = await this.repo.consumePasswordReset(user.id, hash, passwordHash);
    if (count === 0) throw new BadRequestError('Invalid or expired reset token');

    // Force re-login everywhere after a password change.
    await this.repo.revokeAllForUser(user.id, 'PASSWORD_CHANGE');
  }

  /**
   * Accept an org invite: validate the one-time token (hash + expiry), join the org,
   * and auto-login — same response shape as /auth/login, scoped to the inviting org.
   *
   * Two paths, and the split is a security boundary rather than a convenience:
   *
   * - No password on file → first-time activation. The account has no credentials, so
   *   possession of the token IS the proof of identity, and this is the only path
   *   allowed to write a password.
   * - Password on file → an existing account joining an additional org. The supplied
   *   password is VERIFIED, never stored. Writing it here would mean anyone able to
   *   issue an invite could seize any account by inviting its email address and
   *   accepting with a password of their choosing — the invite would be a credential
   *   reset wearing a costume. `staffService.invite` guards the same boundary.
   */
  async acceptInvite(input: AcceptInviteInput, meta: RequestMeta): Promise<AcceptedInvite> {
    const hash = hashOpaqueToken(input.token);
    const member = await usersRepository.findByInviteTokenHash(hash);
    if (!member || !member.user_id || !member.organization_id) {
      throw new BadRequestError('Invalid or already-accepted invite');
    }
    if (member.invitation_expires_at && member.invitation_expires_at.getTime() < Date.now()) {
      throw new BadRequestError('This invite has expired');
    }

    // Both branches burn the token with a compare-and-swap keyed on `hash` — see
    // `usersRepository.activateInvitedUser`'s docblock. `count === 0` means someone else
    // (a concurrent request replaying the same link) already won the race between our
    // read above and this write; the identical message keeps the invite from doubling
    // as an oracle for "was this token already used".
    if (member.user.password_hash) {
      if (!(await verifyPassword(input.password, member.user.password_hash))) {
        // Deliberately not "wrong password for an existing account" — that would let an
        // invite double as an account-existence oracle for any email a caller can guess.
        throw new UnauthorizedError('Invalid or already-accepted invite');
      }
      if (member.user.status !== UserStatus.ACTIVE) {
        throw new ForbiddenError('This account is not active');
      }
      const { count } = await usersRepository.acceptMembership(member.id, hash);
      if (count === 0) throw new BadRequestError('Invalid or already-accepted invite');
    } else {
      const { count } = await usersRepository.activateInvitedUser(
        member.id,
        member.user_id,
        await hashPassword(input.password),
        hash,
        input.name,
      );
      if (count === 0) throw new BadRequestError('Invalid or already-accepted invite');
    }

    const tokens = await this.issueSession({ id: member.user_id }, member.organization_id, meta, 'INVITE');
    await this.repo.touchLastLogin(member.user_id);
    return { ...tokens, username: member.user.username ?? null };
  }

  async listSessions(userId: bigint): Promise<SessionResponse[]> {
    const sessions = await this.repo.listActiveSessions(userId);
    return sessions.map((s) => ({
      id: s.id,
      organization_id: s.organization_id,
      device_info: s.device_info,
      created_at: s.created_at.toISOString(),
      expires_at: s.expires_at?.toISOString() ?? null,
    }));
  }

  async revokeSession(userId: bigint, sessionId: bigint): Promise<void> {
    const session = await this.repo.findOwnedSession(sessionId, userId);
    if (!session) throw new NotFoundError('Session not found');
    await this.repo.revokeSession(sessionId);
  }

  /**
   * Sign someone out of ONE organization — what removing them from it must do. Their sessions
   * in any other shop are untouched (see `AuthRepository.revokeUserSessionsInOrg`).
   */
  async revokeSessionsInOrg(userId: bigint, organizationId: bigint): Promise<number> {
    return (await this.repo.revokeUserSessionsInOrg(userId, organizationId, 'ADMIN')).count;
  }

  /** Sign someone out everywhere because an admin replaced their password. */
  async revokeAllSessionsByAdmin(userId: bigint): Promise<number> {
    return (await this.repo.revokeAllForUser(userId, 'ADMIN')).count;
  }
}

export const authService = new AuthService();
