import type { LanguageInfo } from '@/common/locale';
import type { MemberStatus, OrganizationStatus } from '@/config/constants';

/**
 * Entitlements surfaced by /me: the org's enabled module codes, feature codes, and numeric
 * limits. Always the empty grant: plan entitlements are not used in this system, but the
 * SPA's authStore still reads this shape.
 */
export interface MeEntitlements {
  modules: string[];
  features: string[];
  limits: Record<string, number>;
  usage: Record<string, number>;
}

export interface MeUser {
  id: bigint;
  /** Null for a username-only account — which can't use "Forgot password" until it adds one. */
  email: string | null;
  /** Sign-in ID for people without an email; null for accounts that sign in by email only. */
  username: string | null;
  /**
   * An admin set this password: the apps show the "choose a new password" screen before
   * anything else until `/me/change-password` clears it.
   */
  must_change_password: boolean;
  name: string | null;
  bio: string | null;
  phone: string | null;
  avatar_url: string | null;
  status: string;
  email_verified_at: string | null;
  last_login_at: string | null;
  mfa_enabled: boolean;
  is_platform_staff: boolean;
  platform_staff_role: string | null;
}

export interface MeOrganization {
  id: bigint;
  name: string | null;
  slug: string | null;
  logo_url: string | null;
  currency: string | null;
  /** Display default, loose BCP-47 (`en-US`, and `fr-CA` is legal here). */
  locale: string | null;
  /**
   * The language this tenant AUTHORS its catalog in — the base a translation falls back to.
   * Always a bare `CONTENT_LOCALES` tag. The portal needs it to label the base tab in the
   * translation editor and to know which locale column an import sheet must ignore.
   */
  content_base_locale: string;
  /**
   * The CONTENT languages this tenant publishes in — enabled only, in display order, base
   * included. This is the single source every client renders from: the translation editor's
   * tabs, the language pickers, and the import sheet's per-locale columns. No frontend keeps
   * its own copy of the list any more.
   *
   * DISTINCT from the app's UI language set, which is compile-time and identical for every
   * tenant. An entry with `has_ui_bundle: false` is a language we ship no interface strings
   * for; `ui_fallback_code` names the locale whose chrome renders instead, and is always
   * populated so a client never has to decide.
   */
  languages: LanguageInfo[];
  /**
   * The INTERFACE languages — what a UI language picker renders.
   *
   * A DIFFERENT QUESTION FROM `languages` ABOVE, AND A DIFFERENT ANSWER. That list is which
   * languages the tenant's own catalog TEXT exists in; this is which languages the tenant lets
   * people run the CHROME in. They are switched independently in Settings ▸ Language, and
   * neither is a subset of the other: English chrome over Lao-only content puts English here
   * and nowhere else, while Khmer content the apps ship no strings for is the reverse.
   *
   * Every entry has `has_ui_bundle: true` — the server masks the flag, so a client never has
   * to re-check before calling `changeLanguage`. Never empty.
   */
  ui_languages: LanguageInfo[];
  /**
   * ACCESS state. `/me` is the only org-scoped endpoint that still answers
   * for a SUSPENDED/ARCHIVED org, precisely so the SPA can read this and render a
   * suspended screen. Every other org-scoped call 403s with `organization_suspended` /
   * `organization_archived`. Treat anything other than ACTIVE as "locked, explain why".
   */
  status: OrganizationStatus;
  status_reason: string | null;
  /** Membership-level state; ACTIVE org + inactive membership is a different message. */
  member_status: MemberStatus;
}

export interface MeBranch {
  id: bigint;
  name: string;
  is_default: boolean;
}

/** A compact stored policy, shipped so the SPA can mirror the server's can() for UI gating. */
export interface MePolicy {
  effect: 'ALLOW' | 'DENY';
  action: string;
  subject: string;
  conditions: unknown | null;
  role_id: bigint | null;
}

/**
 * The role the member holds in the selected org. A property of the MEMBERSHIP, not the
 * user — which is why it sits here and not on {@link MeUser}: `/me` answers with
 * `organization: null` for a user who has not selected one, and there is no role to name
 * in that case. Frontends render `name` RAW: system role names are English proper nouns by
 * decision, and a custom role's name is already whatever the org typed.
 */
export interface MeRole {
  id: bigint;
  name: string;
}

/** GET /api/v1/me — the SPA's single bootstrap call. */
export interface MeResponse {
  user: MeUser;
  organization: MeOrganization | null;
  role: MeRole | null;
  permissions: string[];
  branches: MeBranch[];
  default_branch_id: bigint | null;
  policies: MePolicy[];
  entitlements: MeEntitlements;
}

/** What the device IS — parsed at sign-in from the UA + client hints. */
export interface SessionDevice {
  /** "Chrome 141 on macOS 15" — the one line a list row shows. */
  label: string;
  type: string | null; // desktop | mobile | tablet | tv | bot | unknown
  browser: string | null;
  browser_version: string | null;
  os: string | null;
  os_version: string | null;
  engine: string | null;
  model: string | null;
  /** A crawler / CLI / API client rather than a person's browser. */
  is_bot: boolean;
  /** Same-device correlation across sessions; not a security control. */
  fingerprint: string | null;
  user_agent: string | null;
}

/** Where it connected FROM, and whether it has moved since. */
export interface SessionNetwork {
  ip_address: string | null;
  ip_version: string | null;
  type: string | null; // LOOPBACK | PRIVATE | PUBLIC
  /** "This device", "Local network", "Public internet" — plain words for the UI. */
  label: string;
  country_code: string | null;
  region: string | null;
  city: string | null;
  /** "Vientiane, LA" when the edge resolved geo, else null (never invented). */
  location: string | null;
  /** Where the session was last USED from — differs from `ip_address` after roaming. */
  last_ip_address: string | null;
  ip_changed: boolean;
}

/** Self-reported by the SPA (`X-Client-App`/`X-Client-Info`) — helpful, not trusted. */
export interface SessionClient {
  app: string | null;
  app_label: string | null;
  version: string | null;
  locale: string | null;
  timezone: string | null;
  screen: string | null;
  /** The raw payload (platform, cores, memory, display mode…) for the details view. */
  info: Record<string, unknown> | null;
}

/**
 * GET /me/security/sessions — one signed-in device, everything we know about it.
 *
 * `is_current` marks the session that issued the request, resolved from the access
 * token's `sid` claim. It stays false for a token minted before the claim existed —
 * the server then can't identify the current session — so the UI must tolerate
 * "none marked current".
 *
 * `status` exists because the history view (`?status=all`) returns ended sessions
 * too: ACTIVE, REVOKED (someone signed it out — `revoked_reason` says who/why) or
 * EXPIRED (it simply ran out).
 */
export interface SessionView {
  id: bigint;
  organization_id: bigint | null;
  status: 'ACTIVE' | 'REVOKED' | 'EXPIRED';
  is_current: boolean;
  is_suspicious: boolean;
  login_method: string | null;
  revoked_reason: string | null;
  created_at: string;
  last_active_at: string | null;
  expires_at: string | null;
  revoked_at: string | null;
  device: SessionDevice;
  network: SessionNetwork;
  client: SessionClient;
}

/** GET /me/security/sessions — enveloped so the UI gets its counts in one call. */
export interface SessionListView {
  items: SessionView[];
  total: number;
  active_count: number;
  /** null when the caller's token predates the `sid` claim. */
  current_session_id: bigint | null;
}

/** GET /me/security/api-keys — a key row. `key_hash` is NEVER surfaced. */
export interface ApiKeyView {
  id: bigint;
  name: string;
  key_prefix: string;
  scopes: string[];
  last_used_at: string | null;
  last_used_ip: string | null;
  expires_at: string | null;
  revoked_at: string | null;
  created_at: string;
}

/** POST /me/security/api-keys — returns the plaintext secret ONCE. */
export interface ApiKeyCreated {
  api_key: ApiKeyView;
  secret: string;
}

/** GET /me/security/mfa/status — current 2FA posture (no secret material). */
export interface MfaStatusView {
  enabled: boolean;
  verified_at: string | null;
  last_used_at: string | null;
  recovery_codes_remaining: number;
}

/** POST /me/security/mfa/enroll — secret + recovery codes, returned ONCE. `otpauth_uri`
 *  is what the client renders as a QR code. 2FA is not active until `verify`. */
export interface MfaEnrollView {
  secret: string;
  otpauth_uri: string;
  recovery_codes: string[];
}

export type ThemePreference = 'light' | 'dark' | 'system';
export type DensityPreference = 'comfortable' | 'compact';

/**
 * GET/PUT/PATCH /me/preferences — per-user locale, theme and display prefs.
 *
 * Two tiers on the client (the row set says which is which):
 *  - APPLIES NOW  — theme, locale, density, reduce_motion (written on click).
 *  - NEEDS SAVE   — timezone, date_format, time_format, number_locale, landing_route
 *                   (held in a draft until committed, because changing a zone silently
 *                    rewrites every timestamp in the portal — audit trails included).
 *
 * These follow the PERSON, not the posting: they load with no ministry/org context and
 * stay identical across every org the user belongs to. The closed sets
 * (DATE_FORMATS / TIME_FORMATS / LANDING_ROUTES) live in me.schema.ts as the single
 * source of truth — a front-end copy that drifts produces a 422 the UI cannot explain.
 */
export interface MePreferences {
  locale: string;
  theme: ThemePreference;
  currency_display_override: string | null;
  marketing_opt_in: boolean;
  density: DensityPreference;
  reduce_motion: boolean;
  /** IANA zone; null = follow the viewer's system zone. */
  timezone: string | null;
  /** date-fns token from DATE_FORMATS. */
  date_format: string;
  /** date-fns token from TIME_FORMATS. */
  time_format: string;
  /** BCP-47 tag driving Intl.NumberFormat. */
  number_locale: string;
  /** Post-sign-in redirect target — an ALLOWLIST (LANDING_ROUTES), never a free string,
   *  because the server replays it as a redirect (an open value = stored open redirect). */
  landing_route: string;
}
