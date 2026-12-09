import { randomBytes } from 'node:crypto';
import { unlink } from 'node:fs/promises';
import type { ApiKey, Organization, Session, User } from '@/generated/prisma/client';
import { Prisma } from '@/generated/prisma/client';
import { UserStatus } from '@/config/constants';
import type { MemberStatus } from '@/config/constants';
import { env } from '@/config/env';
import {
  BadRequestError,
  ConflictError,
  IdentityConflictError,
  NotFoundError,
  UnauthorizedError,
} from '@/common/errors';
import { resolveOrgLanguages } from '@/common/locale';
import { hashPassword, verifyPassword } from '@/common/utils/password';
import { generateOpaqueToken, hashOpaqueToken } from '@/access/tokens';
import { clientViewOf, deviceViewOf, networkViewOf } from '@/common/utils/device-view';
import { describeIp } from '@/common/utils/network';
import { getStorage } from '@/infra/storage';
import { withTransaction } from '@/infra/prisma';
import { isInternalAvatarKey, resolveAvatarUrl } from '@/infra/storage/avatar';
import { buildVerifyEmailChangeUrl } from '@/infra/notify/links/verify-email-change-link';
import {
  sendEmailChangeVerification,
  sendEmailChangedNotice,
} from '@/infra/notify/notify.email';
import { authRepository } from '@/modules/auth/auth.repository';
import { organizationRepository } from '@/modules/organizations/organization.repository';
import { organizationService } from '@/modules/organizations/organization.service';
import { roleService } from '@/modules/roles/role.service';
import { policyRepository } from '@/modules/policies/policy.repository';
import { type MeRepository, meRepository } from '@/modules/me/me.repository';
import { recordSelfAudit } from '@/modules/me/me.audit';
import { suggestFreeUsername } from '@/modules/users/username-availability';
import type {
  ApiKeyCreated,
  ApiKeyView,
  DensityPreference,
  MeEntitlements,
  MeOrganization,
  MePreferences,
  MeResponse,
  MeUser,
  SessionListView,
  SessionView,
  ThemePreference,
} from '@/modules/me/me.types';
import type {
  ChangePasswordInput,
  ChangeUsernameInput,
  CreateApiKeyInput,
  EmailChangeRequestInput,
  RemoveEmailInput,
  UpdatePreferencesInput,
  UpdateProfileInput,
} from '@/modules/me/me.schema';
import { DATE_FORMATS, DENSITIES, LANDING_ROUTES, TIME_FORMATS } from '@/modules/me/me.schema';

/** Plan entitlements are not used in this system; /me always sends the empty grant (the SPA reads the shape). */
const EMPTY_ENTITLEMENTS: MeEntitlements = { modules: [], features: [], limits: {}, usage: {} };

const DEFAULT_PREFERENCES: MePreferences = {
  locale: 'en-US',
  theme: 'light',
  currency_display_override: null,
  marketing_opt_in: false,
  density: 'comfortable',
  reduce_motion: false,
  timezone: null,
  date_format: 'dd/MM/yyyy',
  time_format: 'HH:mm',
  number_locale: 'en-US',
  landing_route: '/dashboard',
};

/** Keep a stored string only if it's a member of the closed set, else fall back. */
function oneOf<T extends string>(raw: unknown, allowed: readonly T[], fallback: T): T {
  return typeof raw === 'string' && (allowed as readonly string[]).includes(raw) ? (raw as T) : fallback;
}

/** A staged email change is valid for 24h — long enough to reach a second device,
 *  short enough to bound the account-takeover window it exists to prevent. */
const EMAIL_CHANGE_TTL_MS = 24 * 60 * 60 * 1000;

/** Default depth of the sign-in history view (`?status=all`). */
const SESSION_HISTORY_LIMIT = 50;

/** Clears all three pending-email columns in one write. */
const EMPTY_PENDING_EMAIL = {
  pending_email: null,
  pending_email_token_hash: null,
  pending_email_expires_at: null,
} satisfies Prisma.UserUncheckedUpdateInput;

function toMeUser(user: User): MeUser {
  return {
    id: user.id,
    email: user.email,
    username: user.username,
    must_change_password: user.must_change_password,
    name: user.name,
    bio: user.bio,
    phone: user.phone,
    avatar_url: user.avatar_url,
    status: user.status,
    email_verified_at: user.email_verified_at?.toISOString() ?? null,
    last_login_at: user.last_login_at?.toISOString() ?? null,
    mfa_enabled: user.mfa_enabled,
    is_platform_staff: user.is_platform_staff,
    platform_staff_role: user.platform_staff_role,
  };
}

/** Avatars uploaded through /me/avatar are stored as a bare storage KEY; seeded / SSO
 *  avatars may be absolute URLs. Only the former are ours to re-sign or delete
 *  (see {@link isInternalAvatarKey}).
 *
 *  The accepted upload formats are `UPLOAD_ALLOWED_MIME`, gated once in
 *  `uploadSingle` — by the time the route runs the file has already been
 *  re-encoded to WebP (or passed through as GIF), so the only thing left to
 *  rule out here is the non-image the shared allowlist also permits: PDF. */
function isAvatarImage(mimetype: string): boolean {
  return mimetype.startsWith('image/');
}

/** MeUser with its avatar pointer resolved to a loadable URL. */
async function meUserView(user: User): Promise<MeUser> {
  const view = toMeUser(user);
  view.avatar_url = await resolveAvatarUrl(user.avatar_url);
  return view;
}

/**
 * Async for the logo and the languages: `logo_url` is a storage key that must be signed per
 * request (the same rule as the avatar above — see {@link resolveAvatarUrl}), and the content
 * languages are a relation rather than a column on this row.
 *
 * The language read is cached for 60s per org by `resolveOrgLanguages`, so every client
 * of one tenant shares a single query — `/me` itself is uncached and fans
 * out four live queries already, and this does not add a fifth per call.
 */
async function toMeOrg(org: Organization, memberStatus: MemberStatus): Promise<MeOrganization> {
  const [logo_url, languages] = await Promise.all([
    resolveAvatarUrl(org.logo_url),
    resolveOrgLanguages(org.id),
  ]);
  return {
    id: org.id,
    name: org.name,
    slug: org.slug,
    logo_url,
    currency: org.currency_code,
    locale: org.locale,
    content_base_locale: org.content_base_locale,
    languages: languages.entries,
    ui_languages: languages.ui_entries,
    status: org.status,
    status_reason: org.status_reason,
    member_status: memberStatus,
  };
}

function sessionStatus(s: Session, now: Date): SessionView['status'] {
  if (s.revoked_at) return 'REVOKED';
  if (s.expires_at && s.expires_at.getTime() <= now.getTime()) return 'EXPIRED';
  return 'ACTIVE';
}

function toSessionView(s: Session, currentSessionId: bigint | null, now: Date): SessionView {
  const device = deviceViewOf({
    user_agent: s.user_agent,
    // Computed at sign-in WITH the client hints, so it beats anything re-derived here.
    device_label: s.device_info,
    device_type: s.device_type,
    browser_name: s.browser_name,
    browser_version: s.browser_version,
    os_name: s.os_name,
    os_version: s.os_version,
    engine_name: s.engine_name,
    device_model: s.device_model,
  });
  const network = networkViewOf({
    ip: s.ip_address,
    ip_version: s.ip_version,
    network_type: s.network_type,
    country_code: s.country_code,
    region: s.region,
    city: s.city,
  });
  const client = clientViewOf(s);
  // Where the session was last USED from — a session-only concept, so it stays here.
  const lastIp = describeIp(s.last_ip_address ?? s.ip_address).ip_address;
  return {
    id: s.id,
    organization_id: s.organization_id,
    status: sessionStatus(s, now),
    is_current: currentSessionId !== null && s.id === currentSessionId,
    is_suspicious: s.is_suspicious,
    login_method: s.login_method,
    revoked_reason: s.revoked_reason,
    created_at: s.created_at.toISOString(),
    last_active_at: s.last_active_at?.toISOString() ?? null,
    expires_at: s.expires_at?.toISOString() ?? null,
    revoked_at: s.revoked_at?.toISOString() ?? null,
    device: {
      ...device,
      label: device.label ?? 'Unknown client',
      fingerprint: s.device_fingerprint,
    },
    network: {
      ...network,
      last_ip_address: lastIp,
      ip_changed: !!network.ip_address && !!lastIp && network.ip_address !== lastIp,
    },
    client: {
      ...client,
      locale: s.client_locale,
      timezone: s.client_tz,
      screen: s.client_screen,
      info: (s.client_info as Record<string, unknown> | null) ?? null,
    },
  };
}

function toApiKeyView(k: ApiKey): ApiKeyView {
  return {
    id: k.id,
    name: k.name ?? '',
    key_prefix: k.key_prefix ?? '',
    scopes: Array.isArray(k.scopes) ? (k.scopes as string[]) : [],
    last_used_at: k.last_used_at?.toISOString() ?? null,
    last_used_ip: k.last_used_ip ?? null,
    expires_at: k.expires_at?.toISOString() ?? null,
    revoked_at: k.revoked_at?.toISOString() ?? null,
    created_at: k.created_at.toISOString(),
  };
}

/** `bs_` + 48 hex chars. The stored `key_prefix` is the first 8 chars. */
function generateApiKey(): string {
  return `bs_${randomBytes(24).toString('hex')}`;
}

function toPreferences(value: unknown): MePreferences {
  const v = (value ?? {}) as Record<string, unknown>;
  const theme = oneOf<ThemePreference>(v.theme, ['light', 'dark', 'system'], DEFAULT_PREFERENCES.theme);
  return {
    locale: typeof v.locale === 'string' && v.locale ? v.locale : DEFAULT_PREFERENCES.locale,
    theme,
    currency_display_override:
      typeof v.currency_display_override === 'string' && v.currency_display_override
        ? v.currency_display_override
        : null,
    marketing_opt_in: typeof v.marketing_opt_in === 'boolean' ? v.marketing_opt_in : false,
    density: oneOf<DensityPreference>(v.density, DENSITIES, DEFAULT_PREFERENCES.density),
    reduce_motion: typeof v.reduce_motion === 'boolean' ? v.reduce_motion : false,
    timezone: typeof v.timezone === 'string' && v.timezone ? v.timezone : null,
    date_format: oneOf(v.date_format, DATE_FORMATS, DEFAULT_PREFERENCES.date_format),
    time_format: oneOf(v.time_format, TIME_FORMATS, DEFAULT_PREFERENCES.time_format),
    number_locale:
      typeof v.number_locale === 'string' && v.number_locale
        ? v.number_locale
        : DEFAULT_PREFERENCES.number_locale,
    landing_route: oneOf(v.landing_route, LANDING_ROUTES, DEFAULT_PREFERENCES.landing_route),
  };
}

function applyPreferencesPatch(
  current: MePreferences,
  patch: UpdatePreferencesInput,
): MePreferences {
  const next: MePreferences = { ...current };
  if (patch.locale !== undefined) next.locale = patch.locale;
  if (patch.theme !== undefined) next.theme = patch.theme;
  if (patch.currency_display_override !== undefined) {
    const c = patch.currency_display_override?.trim();
    next.currency_display_override = c ? c.toUpperCase() : null;
  }
  if (patch.marketing_opt_in !== undefined) next.marketing_opt_in = patch.marketing_opt_in;
  if (patch.density !== undefined) next.density = patch.density;
  if (patch.reduce_motion !== undefined) next.reduce_motion = patch.reduce_motion;
  if (patch.timezone !== undefined) next.timezone = patch.timezone ?? null;
  if (patch.date_format !== undefined) next.date_format = patch.date_format;
  if (patch.time_format !== undefined) next.time_format = patch.time_format;
  if (patch.number_locale !== undefined) next.number_locale = patch.number_locale;
  if (patch.landing_route !== undefined) next.landing_route = patch.landing_route;
  return next;
}

/**
 * Assembles the SPA bootstrap payload plus the self-service /me surface
 * (sessions, API keys, preferences). Sessions reuse the auth Session model +
 * repository; API keys and preferences use the me repository.
 */
export class MeService {
  constructor(
    private readonly repo = meRepository,
    private readonly auth = authRepository,
  ) {}

  async getMe(userId: bigint, orgId: bigint | null): Promise<MeResponse> {
    const user = await organizationRepository.findUserWithMemberships(userId);
    if (!user || user.status !== UserStatus.ACTIVE) {
      throw new UnauthorizedError('Not authenticated');
    }

    const meUser = await meUserView(user);

    if (!orgId) {
      return {
        user: meUser,
        organization: null,
        role: null,
        permissions: [],
        branches: [],
        default_branch_id: null,
        policies: [],
        entitlements: EMPTY_ENTITLEMENTS,
      };
    }

    // The ONE caller that bypasses the access gate. A suspended org must still be able
    // to load /me: this is what lets the SPA render "your organization is suspended"
    // instead of reading a 403 as a dead session and bouncing to login. Nothing is
    // leaked by saying so — every other org-scoped route still 403s, and the caller is
    // a verified member of the org either way. See LoadContextOptions.
    const ctx = await organizationService.loadContext(userId, orgId, { bypassAccessGate: true });
    const [effectiveRole, policies] = await Promise.all([
      roleService.getEffectiveRole(ctx.membership.role_id),
      policyRepository.loadForMember(ctx.organization.id, ctx.membership.role_id ?? null),
    ]);

    return {
      user: meUser,
      organization: await toMeOrg(ctx.organization, ctx.membership.status),
      role: effectiveRole.role,
      permissions: effectiveRole.codes,
      // No branches in this system; the SPA still reads these two fields.
      branches: [],
      default_branch_id: null,
      policies: policies.map((p) => ({
        effect: p.effect,
        action: p.action,
        subject: p.subject,
        conditions: p.conditions ?? null,
        role_id: p.role_id ?? null,
      })),
      entitlements: EMPTY_ENTITLEMENTS,
    };
  }

  // ── Profile (self-service) ───────────────────────────────────────────────

  /** PATCH /me/profile — name / bio / phone. A cleared field stores null, not ''. */
  async updateProfile(userId: bigint, input: UpdateProfileInput): Promise<MeUser> {
    const norm = (s: string | null | undefined): string | null => {
      const t = s?.trim();
      return t ? t : null;
    };
    const data: Prisma.UserUncheckedUpdateInput = {};
    if (input.name !== undefined) data.name = norm(input.name);
    if (input.bio !== undefined) data.bio = norm(input.bio);
    if (input.phone !== undefined) data.phone = norm(input.phone);
    const user = await this.repo.updateUser(userId, data);
    return meUserView(user);
  }

  // ── Avatar (self-service; no File row, no ministry/org, own lifecycle) ────────

  /**
   * Store the image on a fresh key, move the `avatar_url` pointer, THEN best-effort
   * delete the previous object — so a crash can never orphan the live avatar, and a
   * cached URL can't resurrect a replaced photo. Deletion only touches OUR keys; an
   * external/SSO URL is left alone.
   */
  async uploadAvatar(userId: bigint, file: Express.Multer.File): Promise<MeUser> {
    const storage = getStorage();
    try {
      if (!isAvatarImage(file.mimetype)) {
        throw new BadRequestError('Avatar must be an image');
      }
      const existing = await this.repo.findUserById(userId);
      const previous = existing?.avatar_url ?? null;
      const stored = await storage.save({
        tmpPath: file.path,
        originalName: file.originalname,
        contentType: file.mimetype,
        size: file.size,
        keyPrefix: `avatars/${userId}`,
      });
      const user = await this.repo.updateUser(userId, { avatar_url: stored.key });
      if (isInternalAvatarKey(previous) && previous !== stored.key) {
        await storage.delete(previous).catch(() => undefined);
      }
      return meUserView(user);
    } finally {
      await unlink(file.path).catch(() => undefined);
    }
  }

  /** DELETE /me/avatar — clear the pointer, then best-effort delete our object. */
  async deleteAvatar(userId: bigint): Promise<MeUser> {
    const existing = await this.repo.findUserById(userId);
    const previous = existing?.avatar_url ?? null;
    const user = await this.repo.updateUser(userId, { avatar_url: null });
    if (isInternalAvatarKey(previous)) {
      await getStorage().delete(previous).catch(() => undefined);
    }
    return meUserView(user);
  }

  // ── Password ─────────────────────────────────────────────────────────────

  /**
   * POST /me/change-password. Re-verify the current password (401 on mismatch — it's
   * an oracle, hence the login limiter on the route). An invited-but-never-activated
   * account has no hash to compare, so it is told to use the reset link rather than
   * failing against a null comparison. `revoke_other_sessions` defaults true and spares
   * the caller's own session when the token carries a `sid`; without one it degrades to
   * revoking every session. `orgId` is the org the caller is signed in to, for the audit row.
   */
  async changePassword(
    userId: bigint,
    orgId: bigint | null,
    currentSessionId: bigint | null,
    input: ChangePasswordInput,
  ): Promise<{ revoked_sessions: number }> {
    const user = await this.repo.findUserById(userId);
    if (!user) throw new NotFoundError('User not found');
    if (!user.password_hash) {
      throw new BadRequestError(
        'This account has no password yet. Use the password-reset link to set one.',
      );
    }
    if (!(await verifyPassword(input.current_password, user.password_hash))) {
      throw new UnauthorizedError('Current password is incorrect');
    }
    await this.auth.setPassword(userId, await hashPassword(input.new_password));
    let revoked = 0;
    if (input.revoke_other_sessions) {
      const { count } = currentSessionId
        ? await this.auth.revokeOthersForUser(userId, currentSessionId)
        : await this.auth.revokeAllForUser(userId);
      revoked = count;
    }
    recordSelfAudit({
      user,
      organizationId: orgId,
      // No key may contain "password" — the redactor would blank the very fact recorded.
      // `was_required`: this was the change an admin-set password demanded at sign-in.
      after: {
        action: 'password_changed',
        was_required: user.must_change_password,
        other_sessions_revoked: revoked,
      },
    });
    return { revoked_sessions: revoked };
  }

  // ── Email change (staged: stage → verify → cancel) ──────────────────────────

  /**
   * Stage a change to a new address. Re-verify the current password (an unlocked
   * session is not proof of identity), reject an unchanged or already-taken address,
   * then store the pending address + an opaque token HASH + a 24h expiry. Mail the new
   * inbox a verify link and the old inbox a notice. The live `email` does NOT move here
   * — that is the whole point: it is what stops someone with a borrowed unlocked session
   * from quietly taking the account over. `linkOrigin` is the request Origin already
   * validated against ALLOWED_ORIGINS (null → fall back per audience).
   *
   * Also how a username-only account ADDS an email: there is no old inbox to notify, and
   * the address still goes live only once its own link is opened.
   */
  async requestEmailChange(
    userId: bigint,
    orgId: bigint | null,
    input: EmailChangeRequestInput,
    linkOrigin: string | null,
  ): Promise<void> {
    const user = await this.repo.findUserById(userId);
    if (!user) throw new NotFoundError('User not found');
    if (!(await verifyPassword(input.current_password, user.password_hash))) {
      throw new UnauthorizedError('Current password is incorrect');
    }
    const newEmail = input.new_email.trim().toLowerCase();
    if (newEmail === user.email?.toLowerCase()) {
      throw new BadRequestError('That is already your email address');
    }
    if (await this.repo.findUserByEmail(newEmail)) {
      throw new ConflictError('That email address is already in use');
    }

    const { token, hash } = generateOpaqueToken();
    const base = linkOrigin ?? (user.is_platform_staff ? env.PLATFORM_WEB_URL : env.WEB_BASE_URL);
    const verifyUrl = buildVerifyEmailChangeUrl(token, base);

    // Staging the address and mailing both inboxes are one atomic unit: a failed send now
    // rolls the staged address back, instead of leaving `pending_email` committed next to
    // a verify link that never reached the new inbox and a takeover notice the current
    // owner never saw.
    await withTransaction(async (tx, { afterCommit }) => {
      await this.repo.withDb(tx).updateUser(userId, {
        pending_email: newEmail,
        pending_email_token_hash: hash,
        pending_email_expires_at: new Date(Date.now() + EMAIL_CHANGE_TTL_MS),
      });
      await sendEmailChangeVerification({ to: newEmail, verifyUrl, userId }, { tx, afterCommit });
      if (user.email) {
        await sendEmailChangedNotice({ to: user.email, newEmail, userId }, { tx, afterCommit });
      }
    });
    // Recorded once staged, not once verified: a borrowed session staging a takeover is the
    // event worth seeing, even if the link is never opened. A failed send rolled it back above.
    recordSelfAudit({
      user,
      organizationId: orgId,
      after: { action: 'email_change_requested', pending_email: newEmail },
    });
  }

  // ── Sign-in details: username, removing the email ───────────────────────────

  /**
   * PUT /me/username — set, change or remove your own username. The current password is
   * re-verified (as for the email). Removing it needs an email on file: a person must keep
   * one way to sign in. Sessions are left alone — the sign-in ID changed, the password did not.
   */
  async changeUsername(
    userId: bigint,
    orgId: bigint | null,
    input: ChangeUsernameInput,
  ): Promise<MeUser> {
    const user = await this.repo.findUserById(userId);
    if (!user) throw new NotFoundError('User not found');
    if (!(await verifyPassword(input.current_password, user.password_hash))) {
      throw new UnauthorizedError('Current password is incorrect');
    }
    const next = input.username;
    if (next === user.username) return meUserView(user);
    if (!next && !user.email) {
      throw new BadRequestError('Add an email before removing your username — you need one of them to sign in');
    }
    if (next) {
      const holder = await this.repo.findUserByUsername(next);
      if (holder && holder.id !== userId) throw await this.usernameTaken(next);
    }
    let updated: User;
    try {
      updated = await this.repo.updateUser(userId, { username: next });
    } catch (err) {
      // Taken between the check and the write.
      if (next && err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw await this.usernameTaken(next);
      }
      throw err;
    }
    recordSelfAudit({
      user,
      updated,
      organizationId: orgId,
      before: { username: user.username },
      after: { username: next },
    });
    return meUserView(updated);
  }

  /** The 409 for a username someone else holds, offering a free one close to it. */
  private async usernameTaken(username: string): Promise<IdentityConflictError> {
    const suggestion = await suggestFreeUsername(this.repo, username, null, username);
    return new IdentityConflictError('That username is already taken', {
      field: 'username',
      reason: 'taken',
      suggestion,
    });
  }

  /**
   * POST /me/email/remove — take the email off your account. Only with a username to sign in
   * with instead; after this, "Forgot password" can't reach you (the portal warns first). Any
   * staged change and any reset link already mailed to the old address die with it.
   */
  async removeEmail(
    userId: bigint,
    orgId: bigint | null,
    input: RemoveEmailInput,
  ): Promise<MeUser> {
    const user = await this.repo.findUserById(userId);
    if (!user) throw new NotFoundError('User not found');
    if (!(await verifyPassword(input.current_password, user.password_hash))) {
      throw new UnauthorizedError('Current password is incorrect');
    }
    if (!user.email) throw new BadRequestError('There is no email on your account');
    if (!user.username) {
      throw new BadRequestError('Choose a username before removing your email — you need one of them to sign in');
    }
    const updated = await this.repo.updateUser(userId, {
      email: null,
      email_verified_at: null,
      ...EMPTY_PENDING_EMAIL,
      password_reset_token_hash: null,
      password_reset_expires_at: null,
    });
    recordSelfAudit({
      user,
      updated,
      organizationId: orgId,
      before: { email: user.email },
      after: { email: null },
    });
    return meUserView(updated);
  }

  /**
   * Complete a staged change from its token (PUBLIC — the token is the credential).
   * Reject unknown / expired / already-used, RE-CHECK the address is still free (hours
   * may have passed since staging), then move `email`, stamp `email_verified_at` and
   * clear the pending columns. Returns the new address so a signed-in caller can refresh
   * /me and show it in the header.
   */
  /**
   * Revokes every session on success, including the one that redeemed the token — not
   * "every session but this one" the way `revokeOtherSessions` works. This endpoint is
   * PUBLIC and reached from an inbox, usually on a different device than the one that
   * staged the change, so there is no "current session" that is meaningfully the user's
   * own to spare. And the threat model `requestEmailChange` exists for — someone with a
   * borrowed unlocked session quietly taking the account over — is exactly the case
   * where that borrowed session must die, not survive as the one exemption.
   */
  async verifyEmailChange(token: string): Promise<{ email: string }> {
    const user = await this.repo.findByPendingEmailTokenHash(hashOpaqueToken(token));
    if (!user || !user.pending_email) {
      throw new BadRequestError('Invalid or already-used verification link');
    }
    if (!user.pending_email_expires_at || user.pending_email_expires_at.getTime() < Date.now()) {
      await this.repo.updateUser(user.id, EMPTY_PENDING_EMAIL).catch(() => undefined);
      throw new BadRequestError('This verification link has expired');
    }
    const newEmail = user.pending_email.toLowerCase();
    const taken = await this.repo.findUserByEmail(newEmail);
    if (taken && taken.id !== user.id) {
      throw new ConflictError('That email address is now in use');
    }
    let updated: User;
    try {
      updated = await this.repo.updateUser(user.id, {
        email: newEmail,
        email_verified_at: new Date(),
        ...EMPTY_PENDING_EMAIL,
      });
    } catch (err) {
      // A racing signup could still claim the address between the check and the write.
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new ConflictError('That email address is now in use');
      }
      throw err;
    }
    const { count } = await this.auth.revokeAllForUser(user.id, 'EMAIL_CHANGE');
    recordSelfAudit({
      user,
      updated,
      // PUBLIC, so no session names an org: the row goes where this person's sign-in lands, as a
      // LOGIN row does. The change has already happened — a failed lookup costs the row its org,
      // never the request.
      organizationId: await this.repo.findSignInOrgId(user.id).catch(() => null),
      before: { email: user.email },
      after: { action: 'email_change_verified', email: newEmail, sessions_revoked: count },
    });
    return { email: newEmail };
  }

  /**
   * DELETE /me/email-change — abandon a staged change (clear the pending columns).
   * Recorded only when there was something staged to abandon — clearing already-empty
   * columns on an idle account is not a change (the DELETE is called unconditionally by
   * the SPA on unmount, staged or not).
   */
  async cancelEmailChange(userId: bigint, orgId: bigint | null): Promise<void> {
    const user = await this.repo.findUserById(userId);
    if (!user) throw new NotFoundError('User not found');
    await this.repo.updateUser(userId, EMPTY_PENDING_EMAIL);
    if (user.pending_email) {
      recordSelfAudit({
        user,
        organizationId: orgId,
        before: { pending_email: user.pending_email },
        after: { action: 'email_change_cancelled' },
      });
    }
  }

  // ── Sessions (self-scoped; reuse the auth Session repository) ────────────────

  /**
   * POST /me/security/sessions/revoke-others — every session but the caller's own.
   * `scope` says honestly whether that meant sparing one device or, absent a `sid` claim
   * to spare, ending every session including this one — mirrors `AuthService.logoutAll`'s
   * `{ sessions_revoked, scope }` shape.
   */
  async revokeOtherSessions(userId: bigint, orgId: bigint | null, currentSessionId: bigint | null): Promise<number> {
    const user = await this.repo.findUserById(userId);
    if (!user) throw new NotFoundError('User not found');
    const { count } = currentSessionId
      ? await this.auth.revokeOthersForUser(userId, currentSessionId, 'USER_OTHERS')
      : await this.auth.revokeAllForUser(userId, 'USER_OTHERS');
    recordSelfAudit({
      user,
      organizationId: orgId,
      after: {
        action: 'sessions_revoked',
        sessions_revoked: count,
        scope: currentSessionId ? 'other_devices' : 'all_devices',
      },
    });
    return count;
  }

  /**
   * GET /me/security/sessions. `status: 'active'` is the device list; `'all'` is the
   * sign-in history — ended sessions included, because "I don't recognize that one"
   * is exactly the thing a user needs to be able to notice after the fact.
   *
   * The caller's own session is always sorted FIRST regardless of activity: it is the
   * anchor a person orients by ("that's me — so what are these others?").
   */
  async listSessions(
    userId: bigint,
    currentSessionId: bigint | null,
    options: { status?: 'active' | 'all'; limit?: number } = {},
  ): Promise<SessionListView> {
    const now = new Date();
    const rows =
      options.status === 'all'
        ? await this.auth.listSessionHistory(userId, options.limit ?? SESSION_HISTORY_LIMIT)
        : await this.auth.listActiveSessions(userId);
    const items = rows.map((s) => toSessionView(s, currentSessionId, now));
    items.sort((a, b) => Number(b.is_current) - Number(a.is_current));
    return {
      items,
      total: items.length,
      active_count: items.filter((s) => s.status === 'ACTIVE').length,
      current_session_id: currentSessionId,
    };
  }

  /** GET /me/security/sessions/:id — the details view. 404 unless the session is yours. */
  async getSession(userId: bigint, sessionId: bigint, currentSessionId: bigint | null): Promise<SessionView> {
    const session = await this.auth.findOwnedSession(sessionId, userId);
    if (!session) throw new NotFoundError('Session not found');
    return toSessionView(session, currentSessionId, new Date());
  }

  /**
   * DELETE /me/security/sessions/:id. Signing out the CURRENT session is refused: it
   * would leave the SPA holding a dead token with no sign-out having visibly happened.
   * "Log out" is the button for that, and it clears the refresh cookie too.
   */
  async revokeSession(
    userId: bigint,
    orgId: bigint | null,
    sessionId: bigint,
    currentSessionId: bigint | null,
  ): Promise<void> {
    const session = await this.auth.findOwnedSession(sessionId, userId);
    if (!session) throw new NotFoundError('Session not found');
    if (currentSessionId !== null && sessionId === currentSessionId) {
      throw new BadRequestError('Use log out to end the session you are currently using');
    }
    const user = await this.repo.findUserById(userId);
    if (!user) throw new NotFoundError('User not found');
    await this.auth.revokeSession(sessionId, 'USER');
    recordSelfAudit({
      user,
      organizationId: orgId,
      after: { action: 'session_revoked', session_id: sessionId },
    });
  }

  /** An administrator signs out one of another member's sessions (`POST /users/:id/sessions/:sid`). */
  async revokeSessionOf(userId: bigint, sessionId: bigint): Promise<void> {
    const session = await this.auth.findOwnedSession(sessionId, userId);
    if (!session) throw new NotFoundError('Session not found');
    await this.auth.revokeSession(sessionId, 'ADMIN');
  }

  // ── API keys ─────────────────────────────────────────────────────────────

  async listApiKeys(userId: bigint, orgId: bigint | null): Promise<ApiKeyView[]> {
    const keys = await this.repo.listApiKeys(userId, orgId);
    return keys.map(toApiKeyView);
  }

  /**
   * Creates a key and returns the plaintext secret ONCE; only its bcrypt hash is stored.
   * A new API key is a new long-lived credential, so it's recorded like one — under
   * `key_prefix`, never the secret itself.
   */
  async createApiKey(
    userId: bigint,
    orgId: bigint | null,
    input: CreateApiKeyInput,
  ): Promise<ApiKeyCreated> {
    if (!orgId) throw new BadRequestError('No active organization for this user');
    const user = await this.repo.findUserById(userId);
    if (!user) throw new NotFoundError('User not found');
    const secret = generateApiKey();
    const keyHash = await hashPassword(secret);
    try {
      const record = await this.repo.createApiKey({
        organizationId: orgId,
        userId,
        name: input.name,
        keyPrefix: secret.slice(0, 8),
        keyHash,
        scopes: input.scopes ?? [],
        expiresAt: input.expires_at ?? null,
      });
      recordSelfAudit({
        user,
        organizationId: orgId,
        after: { action: 'api_key_created', name: record.name, key_prefix: record.key_prefix },
      });
      return { api_key: toApiKeyView(record), secret };
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new ConflictError('An API key with that name already exists');
      }
      throw err;
    }
  }

  async revokeApiKey(userId: bigint, orgId: bigint | null, keyId: bigint): Promise<void> {
    const key = await this.repo.findApiKeyById(keyId);
    if (!key || key.user_id !== userId || key.deleted_at)
      throw new NotFoundError('API key not found');
    const user = await this.repo.findUserById(userId);
    if (!user) throw new NotFoundError('User not found');
    await this.repo.revokeApiKey(keyId);
    recordSelfAudit({
      user,
      organizationId: orgId,
      after: { action: 'api_key_revoked', name: key.name, key_prefix: key.key_prefix },
    });
  }

  // ── Preferences ─────────────────────────────────────────────────────────

  async getPreferences(userId: bigint): Promise<MePreferences> {
    const row = await this.repo.findPreferences(userId);
    return row ? toPreferences(row.value) : { ...DEFAULT_PREFERENCES };
  }

  async updatePreferences(
    userId: bigint,
    orgId: bigint | null,
    patch: UpdatePreferencesInput,
  ): Promise<MePreferences> {
    const existing = await this.repo.findPreferences(userId);
    const current = existing ? toPreferences(existing.value) : { ...DEFAULT_PREFERENCES };
    // Empty patch → return current without writing a phantom row.
    if (Object.keys(patch).length === 0) return current;
    const next = applyPreferencesPatch(current, patch);
    const row = await this.repo.upsertPreferences(userId, next);
    return toPreferences(row.value);
  }
}

export const meService = new MeService();
