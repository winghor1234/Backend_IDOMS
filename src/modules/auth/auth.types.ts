/** Wire response shapes — raw payloads, no envelope (per the API contract). */

export interface TokenPair {
  access_token: string;
  refresh_token: string;
  token_type: 'bearer';
  expires_in: number;
}

export interface RegisterResponse extends TokenPair {
  user_id: bigint;
  email: string;
}

export type LoginResponse = TokenPair;

/** Staff-only login (platform operations console) — tokens plus the staff identity. */
export interface PlatformLoginResponse extends TokenPair {
  user_id: bigint;
  email: string | null;
  username: string | null;
  name: string | null;
  platform_staff_role: string | null;
}

export interface RefreshResponse {
  access_token: string;
  token_type: 'bearer';
  expires_in: number;
}

export interface SessionResponse {
  id: bigint;
  organization_id: bigint | null;
  device_info: string | null;
  created_at: string;
  expires_at: string | null;
}

/**
 * Request metadata captured for the Session row (device/audit trail). Assembled by
 * `requestMeta(req)` — IP + network class, User-Agent parsed against client hints, and
 * the SPA's self-reported system info. Re-exported here because every caller reaches
 * for it through the auth module.
 */
export type { RequestMeta } from '@/common/utils/request-meta';

/** Internal service results (controller adds the cookie + HTTP shape). */
export interface IssuedTokens {
  accessToken: string;
  refreshToken: string;
  /** ACCESS-token lifetime, in seconds — this is what `expires_in` on the wire means. */
  expiresIn: number;
  /**
   * What the controller should pass to `setRefreshCookie`: a lifetime in ms, or `null` for a
   * session cookie with no Max-Age (an unticked "keep me signed in"). Internal to the
   * service→controller hop; it is never serialised into the response body.
   */
  cookieMaxAgeMs: number | null;
}

export interface IssuedPlatformTokens extends IssuedTokens {
  userId: bigint;
  email: string | null;
  username: string | null;
  name: string | null;
  platformStaffRole: string | null;
}

/** Accept-invite result: the session plus the username the person signs in with next time. */
export interface AcceptedInvite extends IssuedTokens {
  username: string | null;
}

/** A 2FA challenge handed back when the account has two-factor auth enabled. The client
 *  collects a code and calls the matching `.../mfa` completion route with this token. */
export interface MfaChallenge {
  mfaToken: string;
}

/**
 * login / platformLogin either issue tokens outright or, for a 2FA-enabled account,
 * return a challenge instead. The controller maps the challenge branch to
 * `{ mfa_required: true, mfa_token }`.
 */
export type LoginOutcome<T extends IssuedTokens = IssuedTokens> =
  | { mfaRequired: false; tokens: T }
  | { mfaRequired: true; challenge: MfaChallenge };
