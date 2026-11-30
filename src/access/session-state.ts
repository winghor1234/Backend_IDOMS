import { SessionRevokedError } from '@/common/errors';

/**
 * Makes "sign out this device" actually stop that device.
 *
 * Access tokens are self-contained JWTs, so revoking a Session row only kills the
 * REFRESH path: the signed-out browser still holds an access token that verifies
 * fine, and it keeps creating, editing and reading for the rest of that token's
 * lifetime (15 minutes by default). That is the bug this module closes — `authGuard`
 * asks here, on every authenticated request, whether the token's session (`sid`) is
 * still live, so a revoked device is bounced to the login screen on its very next
 * action.
 *
 * WHY A CACHE: the question is a primary-key read, but it now sits on the hot path of
 * every authenticated request. Live answers are cached for a few seconds; dead ones
 * for longer than any access token can live, because a revoked session never comes
 * back. Revocation still feels INSTANT rather than TTL-delayed, because every revoke
 * path in this process reports itself here (`noteSessionRevoked` /
 * `noteUserSessionsRevoked`) and poisons the entry on the spot — the TTL only bounds
 * staleness for a revoke performed by a DIFFERENT instance.
 *
 * PORTABILITY: the library ships with no reader. An app that never calls
 * `setSessionStateReader` keeps the old stateless behaviour; this app wires the
 * Prisma-backed one from `modules/auth/auth.repository.ts`.
 */

/** The only three columns the decision needs. */
export interface SessionLiveness {
  user_id: bigint;
  revoked_at: Date | null;
  expires_at: Date | null;
}

/** Resolves to null when the session row does not exist (deleted / never existed). */
export type SessionStateReader = (sessionId: bigint) => Promise<SessionLiveness | null>;

/** A live answer may be up to this stale — the bound only applies across instances. */
const LIVE_TTL_MS = 10_000;
/**
 * A dead answer is cached far beyond any access token's lifetime: `revoked_at` is
 * never cleared and `expires_at` never moves forward, so re-reading could not change
 * the verdict — it would only let a revoked token generate a query per request.
 */
const DEAD_TTL_MS = 60 * 60 * 1000;
/** Bound on memory. Sessions are per-device, so this is a very generous ceiling. */
const MAX_ENTRIES = 10_000;

interface Entry {
  /** Known only for sessions we have actually read; null for poisoned-on-revoke ones. */
  userId: bigint | null;
  live: boolean;
  until: number;
}

let reader: SessionStateReader | null = null;
const cache = new Map<string, Entry>();

/** App wiring. Passing null restores the stateless behaviour (and drops the cache). */
export function setSessionStateReader(next: SessionStateReader | null): void {
  reader = next;
  cache.clear();
}

/** Test seam — also used when a fixture needs a clean slate between cases. */
export function clearSessionStateCache(): void {
  cache.clear();
}

function remember(key: string, entry: Entry): void {
  // Wholesale clear rather than LRU bookkeeping: the map is a cache, the ceiling is
  // never reached in practice, and a rebuild costs one PK read per active session.
  if (cache.size >= MAX_ENTRIES && !cache.has(key)) cache.clear();
  cache.set(key, entry);
}

/**
 * Is this session still usable? Unknown sessions (no row) are NOT live — a session
 * that was hard-deleted must not outlive its row.
 */
export async function isSessionLive(sessionId: bigint): Promise<boolean> {
  if (!reader) return true;

  const key = sessionId.toString();
  const now = Date.now();
  const hit = cache.get(key);
  if (hit && hit.until > now) return hit.live;

  const state = await reader(sessionId);
  const live = !!state && state.revoked_at === null && (state.expires_at?.getTime() ?? 0) > now;
  remember(key, {
    userId: state?.user_id ?? null,
    live,
    until: now + (live ? LIVE_TTL_MS : DEAD_TTL_MS),
  });
  return live;
}

/** `isSessionLive` as a guard: throws the 401 the SPA turns into "signed out elsewhere". */
export async function assertSessionLive(sessionId: bigint): Promise<void> {
  if (!(await isSessionLive(sessionId))) throw new SessionRevokedError();
}

/** Called by the revoke paths so the very next request from that device is refused. */
export function noteSessionRevoked(sessionId: bigint): void {
  const key = sessionId.toString();
  remember(key, {
    userId: cache.get(key)?.userId ?? null,
    live: false,
    until: Date.now() + DEAD_TTL_MS,
  });
}

/**
 * Bulk revoke (logout-all / sign out other devices / password change). Only cached
 * sessions can be poisoned, which is exactly the right set: anything not cached will
 * be read fresh from the database on its next request and find itself revoked.
 */
export function noteUserSessionsRevoked(userId: bigint, exceptSessionId?: bigint | null): void {
  const until = Date.now() + DEAD_TTL_MS;
  for (const [key, entry] of cache) {
    if (entry.userId !== userId) continue;
    if (exceptSessionId != null && key === exceptSessionId.toString()) continue;
    cache.set(key, { ...entry, live: false, until });
  }
}
