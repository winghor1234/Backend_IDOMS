import jwt, { type JwtPayload, type SignOptions } from 'jsonwebtoken';
import { env } from '@/config/env';
import { TokenType } from '@/config/constants';
import { UnauthorizedError } from '@/common/errors';

/**
 * HS256 JWT helpers, wire-compatible with the FastAPI reference:
 * - access  {sub, org_id?, sid?, type:"access"} TTL 15m
 * - refresh {sub, session_id, type:"refresh"}   TTL 7d
 *
 * Password reset is deliberately NOT here: a JWT cannot be revoked, so the grant lives
 * in the database as an opaque hash (`user.password_reset_token_hash`) and is burned on
 * use — see `modules/auth/password-reset.ts`.
 *
 * `sid` (the issuing Session's id) is an ADDITIVE claim: it lets self-service routes
 * spare the caller's own session (revoke-others, password change) without a DB round
 * trip. It is optional for backward compatibility — a token minted before this claim
 * (or by the org-switch path, which has no session in hand) simply carries no `sid`,
 * and callers treat that as "cannot identify the current session" (revoke all).
 *
 * Every token carries `type` so one can never be replayed as another. `iat`/`exp`
 * are added by jsonwebtoken.
 *
 * ID REPRESENTATION: entity ids are `bigint`, but JWT claims are JSON and JSON has no
 * bigint — a signed id is necessarily a decimal STRING on the wire, and `jwt.verify`
 * hands it back as a string. This module is the seam that hides that: signing converts
 * bigint → string on the way in, verification converts string → bigint on the way out,
 * so callers only ever handle `bigint` and the string form never escapes this file.
 *
 * Declaring the claims as `bigint` WITHOUT parsing would type-check and still be wrong at
 * runtime — `payload.sub` would be a string wearing a bigint's type, and every downstream
 * comparison against a real id would quietly fail. Hence the explicit parse below.
 */

export interface AccessTokenPayload extends Omit<JwtPayload, 'sub'> {
  sub: bigint;
  type: 'access';
  org_id?: bigint | null;
  /** Issuing Session id; null when the token predates the claim or has no session. */
  sid?: bigint | null;
}
export interface RefreshTokenPayload extends Omit<JwtPayload, 'sub'> {
  sub: bigint;
  type: 'refresh';
  session_id: bigint;
}
/**
 * Issued after a correct password when the account has 2FA on, and exchanged (with a
 * valid code) for a real session. Short-lived, carries no access rights on its own.
 * `scope` keeps a regular-login challenge from completing a platform-login and vice
 * versa; `org_id` is the active org resolved at the password step, replayed so the
 * completion doesn't have to re-derive it.
 */
export interface MfaChallengePayload extends Omit<JwtPayload, 'sub'> {
  sub: bigint;
  type: 'mfa';
  org_id?: bigint | null;
  scope: 'user' | 'platform';
  /** The password step's "keep me signed in" choice; undefined when the client sent none. */
  remember?: boolean;
}

const baseOptions = { algorithm: env.JWT_ALGORITHM } satisfies SignOptions;

export function signAccessToken(
  userId: bigint,
  orgId: bigint | null,
  sessionId: bigint | null = null,
): string {
  return jwt.sign(
    {
      sub: userId.toString(),
      type: TokenType.ACCESS,
      org_id: orgId === null ? null : orgId.toString(),
      // Omit `sid` entirely when absent so the token stays byte-for-byte compatible
      // with consumers that don't expect it.
      ...(sessionId === null ? {} : { sid: sessionId.toString() }),
    },
    env.JWT_SECRET,
    { ...baseOptions, expiresIn: env.accessTtlSec },
  );
}

/**
 * `ttlSec` defaults to the global window, so every existing call site is unchanged. It is
 * supplied only by the sign-in paths, which resolve it from the caller's `remember_me`.
 *
 * This token's `exp` is the ONLY place a session's chosen lifetime is persisted — see
 * `refreshTokenTtlSec`.
 */
export function signRefreshToken(userId: bigint, sessionId: bigint, ttlSec: number = env.refreshTtlSec): string {
  return jwt.sign(
    { sub: userId.toString(), type: TokenType.REFRESH, session_id: sessionId.toString() },
    env.JWT_SECRET,
    { ...baseOptions, expiresIn: ttlSec },
  );
}

/**
 * Recover the lifetime this session was signed in for, from the refresh token itself.
 *
 * This works — and needs no new column — precisely BECAUSE the refresh token string is
 * never rotated (see the module doc on `AuthService`): `iat` and `exp` are stamped once at
 * sign-in and stay readable for the session's whole life. The session row cannot answer
 * this instead, because its `expires_at` slides forward on every refresh.
 *
 * A token minted before this feature carries `exp - iat === env.refreshTtlSec`, so it
 * resolves to exactly today's behaviour. A token missing either claim (nothing we sign, but
 * the shared-DB reference service is not ours) falls back to the same global default rather
 * than to zero, which would expire the session on the spot.
 */
export function refreshTokenTtlSec(payload: RefreshTokenPayload): number {
  // `iat`/`exp` arrive as `any`: RefreshTokenPayload extends Omit<JwtPayload, 'sub'>, and
  // Omit over JwtPayload's index signature erases the named claims. Hence the runtime checks
  // rather than a destructure — they are what actually narrows these to numbers.
  const iat: unknown = payload.iat;
  const exp: unknown = payload.exp;
  if (typeof iat !== 'number' || typeof exp !== 'number') return env.refreshTtlSec;
  const ttl = exp - iat;
  return ttl > 0 ? ttl : env.refreshTtlSec;
}

/**
 * Parse an id claim back to a bigint. Accepts the string form we sign, and tolerates a
 * number in case a token was minted elsewhere. Anything else — including a non-numeric
 * string — yields null so the caller can reject the token rather than proceed with a
 * meaningless id.
 */
function claimToId(value: unknown): bigint | null {
  if (typeof value === 'bigint') return value;
  if (typeof value === 'number') return Number.isSafeInteger(value) ? BigInt(value) : null;
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return /^\d+$/.test(trimmed) ? BigInt(trimmed) : null;
}

/** Verify signature + expiry + `type`; throws UnauthorizedError on any failure. */
function verify(token: string, expectedType: string): JwtPayload {
  let decoded: string | JwtPayload;
  try {
    decoded = jwt.verify(token, env.JWT_SECRET, { algorithms: [env.JWT_ALGORITHM] });
  } catch {
    throw new UnauthorizedError('Invalid or expired token');
  }
  if (typeof decoded !== 'object' || decoded === null || decoded.type !== expectedType || !decoded.sub) {
    throw new UnauthorizedError('Invalid or expired token');
  }
  return decoded;
}

/** Verify + convert the `sub` claim, which every token type carries. */
function verifyWithSubject(token: string, expectedType: string): Omit<JwtPayload, 'sub'> & { sub: bigint } {
  const decoded = verify(token, expectedType);
  const sub = claimToId(decoded.sub);
  if (sub === null) throw new UnauthorizedError('Invalid or expired token');
  return { ...decoded, sub };
}

export function verifyAccessToken(token: string): AccessTokenPayload {
  const decoded = verifyWithSubject(token, TokenType.ACCESS);
  // `org_id` is legitimately absent before onboarding, so only a PRESENT-but-unparseable
  // value is an error; missing stays null.
  const rawOrg = (decoded as { org_id?: unknown }).org_id;
  const orgId = rawOrg === undefined || rawOrg === null ? null : claimToId(rawOrg);
  if (rawOrg !== undefined && rawOrg !== null && orgId === null) {
    throw new UnauthorizedError('Invalid or expired token');
  }
  // `sid` is optional; only a PRESENT-but-unparseable value is an error (missing → null).
  const rawSid = (decoded as { sid?: unknown }).sid;
  const sid = rawSid === undefined || rawSid === null ? null : claimToId(rawSid);
  if (rawSid !== undefined && rawSid !== null && sid === null) {
    throw new UnauthorizedError('Invalid or expired token');
  }
  return { ...decoded, type: 'access', org_id: orgId, sid } as AccessTokenPayload;
}

export function verifyRefreshToken(token: string): RefreshTokenPayload {
  const decoded = verifyWithSubject(token, TokenType.REFRESH);
  const sessionId = claimToId((decoded as { session_id?: unknown }).session_id);
  if (sessionId === null) throw new UnauthorizedError('Invalid or expired token');
  return { ...decoded, type: 'refresh', session_id: sessionId } as RefreshTokenPayload;
}

/** Five minutes: long enough to open the authenticator app, short enough to bound the
 *  window in which a captured challenge could be replayed. */
const MFA_CHALLENGE_TTL_SEC = 5 * 60;

/**
 * `rememberMe` rides the challenge because the CHOICE is made at the password step but the
 * session is only issued at the code step. Carrying it here rather than asking the client to
 * re-send it keeps one path and leaves nothing to drift in between.
 *
 * Omitted from the payload entirely when undefined — mirroring how `sid` is handled above —
 * so an absent choice stays absent all the way through 2FA rather than becoming `false`.
 */
export function signMfaChallengeToken(
  userId: bigint,
  orgId: bigint | null,
  scope: 'user' | 'platform',
  rememberMe?: boolean,
): string {
  return jwt.sign(
    {
      sub: userId.toString(),
      type: TokenType.MFA,
      org_id: orgId === null ? null : orgId.toString(),
      scope,
      ...(rememberMe === undefined ? {} : { remember: rememberMe }),
    },
    env.JWT_SECRET,
    { ...baseOptions, expiresIn: MFA_CHALLENGE_TTL_SEC },
  );
}

export function verifyMfaChallengeToken(token: string): MfaChallengePayload {
  const decoded = verifyWithSubject(token, TokenType.MFA);
  const rawOrg = (decoded as { org_id?: unknown }).org_id;
  const orgId = rawOrg === undefined || rawOrg === null ? null : claimToId(rawOrg);
  if (rawOrg !== undefined && rawOrg !== null && orgId === null) {
    throw new UnauthorizedError('Invalid or expired token');
  }
  const scope = (decoded as { scope?: unknown }).scope;
  if (scope !== 'user' && scope !== 'platform') {
    throw new UnauthorizedError('Invalid or expired token');
  }
  // Anything other than a real boolean is treated as "not stated", which lands on the
  // unchanged global window — the safe direction for a malformed or pre-feature token.
  const rawRemember = (decoded as { remember?: unknown }).remember;
  const remember = typeof rawRemember === 'boolean' ? rawRemember : undefined;
  return { ...decoded, type: 'mfa', org_id: orgId, scope, remember } as MfaChallengePayload;
}
