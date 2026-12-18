import type { Prisma } from '@/generated/prisma/client';
import { BaseRepository } from '@/infra/prisma';
import {
  noteSessionRevoked,
  noteUserSessionsRevoked,
  setSessionStateReader,
} from '@/access/session-state';
import { env } from '@/config/env';
import type { LoginMethod, RequestMeta, RevokeReason } from '@/common/utils/request-meta';
import { parseSignInId } from '@/common/validation/username';
import { phoneKey } from '@/common/validation/phone-key';

const SIGN_IN_INCLUDE = { organization_members: { where: { deleted_at: null } } } as const;

export interface CreateSessionInput {
  userId: bigint;
  organizationId: bigint | null;
  expiresAt: Date;
  /** Everything device/network we could read off the sign-in request. */
  meta: RequestMeta;
  loginMethod: LoginMethod;
}

/** What a session touch may refresh — a session that MOVED is the interesting case. */
export interface SessionActivityInput {
  ipAddress: string | null;
  userAgent: string | null;
}

export class AuthRepository extends BaseRepository {
  /**
   * Resolve whatever was typed into a sign-in box — an email or a username, classified by
   * {@link parseSignInId} — to the account, or null. Only LIVE memberships come back: a
   * soft-deleted one used to ride along, and `activeOrgId` could then sign a removed member
   * straight back into the shop that removed them.
   */
  async findUserBySignInId(raw: string) {
    const id = parseSignInId(raw);
    if (!id) return null;
    const include = SIGN_IN_INCLUDE;
    if (id.kind === 'email') return this.db.user.findUnique({ where: { email: id.value }, include });
    const byUsername = await this.db.user.findUnique({ where: { username: id.value }, include });
    return byUsername ?? this.findUserByPhone(raw);
  }

  /**
   * Design `Auth`: staff may also sign in with their phone number. `user.phone` is free text
   * and not unique, so it is compared by {@link phoneKey}, and a number two live accounts share
   * matches nobody (that sign-in fails exactly like a wrong password; use the email).
   */
  private async findUserByPhone(raw: string) {
    const key = phoneKey(raw);
    if (!key) return null;
    const rows = await this.db.user.findMany({
      where: { phone: { not: null }, deleted_at: null },
      select: { id: true, phone: true },
    });
    const [hit, ...others] = rows.filter((u) => phoneKey(u.phone) === key);
    if (!hit || others.length) return null;
    return this.db.user.findUnique({ where: { id: hit.id }, include: SIGN_IN_INCLUDE });
  }

  findUserById(id: bigint) {
    return this.db.user.findUnique({ where: { id } });
  }

  createUser(data: Prisma.UserCreateInput) {
    return this.db.user.create({ data });
  }

  touchLastLogin(id: bigint) {
    return this.db.user.update({ where: { id }, data: { last_login_at: new Date() } });
  }

  /**
   * A password the person CHOSE (change-password). Clears `must_change_password`: whatever an
   * admin set is gone, which is all that flag ever asked for.
   */
  setPassword(id: bigint, passwordHash: string) {
    return this.db.user.update({
      where: { id },
      data: { password_hash: passwordHash, must_change_password: false },
    });
  }

  /**
   * Store (or replace) the single-use reset grant. Overwriting IS the invalidation
   * mechanism — a newly issued link silently kills any outstanding one.
   */
  setPasswordResetGrant(id: bigint, hash: string, expiresAt: Date) {
    return this.db.user.update({
      where: { id },
      data: { password_reset_token_hash: hash, password_reset_expires_at: expiresAt },
    });
  }

  findByPasswordResetTokenHash(hash: string) {
    return this.db.user.findFirst({ where: { password_reset_token_hash: hash } });
  }

  /**
   * Compare-and-swap consume: set the password ONLY if the grant is still the one we
   * looked up, and burn it in the same statement. A replay (or a double-submit) finds
   * the hash already null, matches no row and comes back `count: 0` — that is what makes
   * the link single-use under a race, not merely sequentially. `updateMany` is required
   * because `update` only accepts a unique `where`.
   */
  consumePasswordReset(id: bigint, hash: string, passwordHash: string) {
    return this.db.user.updateMany({
      where: { id, password_reset_token_hash: hash },
      data: {
        password_hash: passwordHash,
        password_reset_token_hash: null,
        password_reset_expires_at: null,
        // The person chose this one — see `setPassword`.
        must_change_password: false,
      },
    });
  }

  /**
   * Persist the sign-in device snapshot alongside the session. `last_*` starts equal
   * to the sign-in values so "moved since sign-in" is a straight column comparison
   * rather than a null dance.
   */
  createSession(input: CreateSessionInput) {
    const m = input.meta;
    return this.db.session.create({
      data: {
        user_id: input.userId,
        organization_id: input.organizationId,
        expires_at: input.expiresAt,
        login_method: input.loginMethod,

        ip_address: m.ipAddress,
        ip_version: m.ipVersion,
        network_type: m.networkType,
        country_code: m.countryCode,
        region: m.region,
        city: m.city,
        last_ip_address: m.ipAddress,

        user_agent: m.userAgent,
        last_user_agent: m.userAgent,
        device_info: m.deviceLabel,
        device_fingerprint: m.deviceFingerprint,
        browser_name: m.browserName,
        browser_version: m.browserVersion,
        os_name: m.osName,
        os_version: m.osVersion,
        engine_name: m.engineName,
        device_type: m.deviceType,
        device_model: m.deviceModel,

        client_app: m.clientApp,
        client_version: m.clientVersion,
        client_locale: m.clientLocale,
        client_tz: m.clientTimezone,
        client_screen: m.clientScreen,
        client_info: (m.clientInfo ?? undefined) as Prisma.InputJsonValue | undefined,
      },
    });
  }

  bindSessionToken(id: bigint, refreshTokenHash: string) {
    return this.db.session.update({
      where: { id },
      data: { refresh_token_hash: refreshTokenHash, last_active_at: new Date() },
    });
  }

  /**
   * Mark a session as still in use, and record where from. Flags `is_suspicious` the
   * first time the User-Agent changes mid-session: a refresh token replayed from a
   * different browser is the shape credential theft takes here. A changed IP alone is
   * NOT flagged — phones roam between cell and wifi constantly, and a warning everyone
   * learns to ignore protects nobody.
   *
   * Also SLIDES `expires_at` forward to `at + ttlSec`, capped at
   * `createdAt + SESSION_ABSOLUTE_MAX_DAYS`. Without this, `expires_at` stays pinned to
   * its value from sign-in (`issueSession`'s one-time write) and every session — active
   * or not — dies exactly `ttlSec` after login, mid-session for anyone still using it. The
   * absolute cap keeps this from becoming "never expires" for a device that's refreshed
   * continuously.
   *
   * `ttlSec` is THIS session's window, recovered from its refresh token, and defaults to
   * the global one so every pre-existing caller is unchanged. It has to be passed: sliding
   * from `env.refreshTtlSec` unconditionally would quietly promote a 12-hour "shared desk"
   * session back to the global window on its very first refresh, roughly fifteen minutes
   * after sign-in — which would make the whole opt-out do nothing.
   *
   * The cap yields to `ttlSec` when that is the larger of the two, so a deployment that
   * configures a remember-window longer than SESSION_ABSOLUTE_MAX_DAYS gets the window it
   * promised the user rather than a silently truncated one. With the shipped 30 d / 7 d /
   * 30 d defaults this is arithmetically identical to the previous `absoluteMax`.
   *
   * `updateMany` (not `update`) so a concurrently revoked session simply matches zero
   * rows instead of throwing into a request that has nothing to do with it.
   */
  touchSessionActivity(
    id: bigint,
    at: Date,
    activity: SessionActivityInput,
    markSuspicious: boolean,
    createdAt: Date,
    ttlSec: number = env.refreshTtlSec,
  ) {
    const slidingExpiry = at.getTime() + ttlSec * 1000;
    const absoluteMax = createdAt.getTime() + Math.max(env.sessionAbsoluteMaxSec, ttlSec) * 1000;
    return this.db.session.updateMany({
      where: { id, revoked_at: null },
      data: {
        last_active_at: at,
        last_ip_address: activity.ipAddress,
        last_user_agent: activity.userAgent,
        expires_at: new Date(Math.min(slidingExpiry, absoluteMax)),
        ...(markSuspicious ? { is_suspicious: true } : {}),
      },
    });
  }

  findSessionById(id: bigint) {
    return this.db.session.findUnique({ where: { id }, include: { user: true } });
  }

  /**
   * The three columns `authGuard` needs to decide whether a still-valid access token
   * belongs to a session that is still allowed to act. Deliberately a narrow `select`:
   * this runs (behind a short cache) on every authenticated request.
   */
  findSessionLiveness(id: bigint) {
    return this.db.session.findUnique({
      where: { id },
      select: { user_id: true, revoked_at: true, expires_at: true },
    });
  }

  /**
   * `reason` is what the sign-in history renders as "Signed out by…".
   *
   * Every revoke below also tells the access layer (`note*Revoked`), so the signed-out
   * device is refused on its NEXT request instead of when its access token happens to
   * expire. Doing it here rather than in the services is deliberate — this is the one
   * choke point every revoke path already goes through, so none can forget.
   */
  async revokeSession(id: bigint, reason: RevokeReason = 'USER') {
    const session = await this.db.session.update({
      where: { id },
      data: { revoked_at: new Date(), revoked_reason: reason },
    });
    noteSessionRevoked(id);
    return session;
  }

  async revokeAllForUser(userId: bigint, reason: RevokeReason = 'LOGOUT_ALL') {
    const result = await this.db.session.updateMany({
      where: { user_id: userId, revoked_at: null },
      data: { revoked_at: new Date(), revoked_reason: reason },
    });
    noteUserSessionsRevoked(userId);
    return result;
  }

  /**
   * Revoke the user's sessions in ONE org — what removing a member from a shop must do. By id,
   * with `noteSessionRevoked` per row, and deliberately NOT `noteUserSessionsRevoked(userId)`:
   * that marks every session the user holds as dead for an hour (session-state.ts), which
   * would sign someone who works at two shops out of the OTHER one as well.
   */
  async revokeUserSessionsInOrg(userId: bigint, organizationId: bigint, reason: RevokeReason = 'ADMIN') {
    const live = await this.db.session.findMany({
      where: { user_id: userId, organization_id: organizationId, revoked_at: null },
      select: { id: true },
    });
    if (!live.length) return { count: 0 };
    const ids = live.map((s) => s.id);
    const result = await this.db.session.updateMany({
      where: { id: { in: ids }, revoked_at: null },
      data: { revoked_at: new Date(), revoked_reason: reason },
    });
    for (const id of ids) noteSessionRevoked(id);
    return result;
  }

  /** Revoke every active session for the user EXCEPT the given one (the caller's own). */
  async revokeOthersForUser(userId: bigint, exceptSessionId: bigint, reason: RevokeReason = 'USER_OTHERS') {
    const result = await this.db.session.updateMany({
      where: { user_id: userId, revoked_at: null, id: { not: exceptSessionId } },
      data: { revoked_at: new Date(), revoked_reason: reason },
    });
    noteUserSessionsRevoked(userId, exceptSessionId);
    return result;
  }

  listActiveSessions(userId: bigint) {
    return this.db.session.findMany({
      where: { user_id: userId, revoked_at: null, expires_at: { gt: new Date() } },
      orderBy: [{ last_active_at: 'desc' }, { created_at: 'desc' }],
    });
  }

  /**
   * Sign-in history: active AND finished sessions, newest first. This is the "was that
   * me?" view — a revoked session that nobody recognizes is the whole point, so ended
   * rows must remain visible rather than vanishing the moment they are signed out.
   */
  listSessionHistory(userId: bigint, limit: number) {
    return this.db.session.findMany({
      where: { user_id: userId },
      orderBy: [{ created_at: 'desc' }],
      take: limit,
    });
  }

  findOwnedSession(id: bigint, userId: bigint) {
    return this.db.session.findFirst({ where: { id, user_id: userId } });
  }
}

export const authRepository = new AuthRepository();

/**
 * Teach `authGuard` how to see revocations. Registered from THIS module because it is
 * the module that owns session rows — the access library stays app-agnostic and simply
 * skips the check while no reader is set. Importing anything from the auth module (the
 * router does, always) is what installs it.
 */
setSessionStateReader((id) => authRepository.findSessionLiveness(id));
