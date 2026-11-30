import type { Request, RequestHandler } from 'express';
import { UnauthorizedError } from '@/common/errors';
import { assertSessionLive } from './session-state';
import { verifyAccessToken } from './tokens';

/** Extract the raw Bearer token, or null when absent/malformed. */
export function bearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  return header.slice('Bearer '.length).trim();
}

/**
 * Gate for authenticated routes. Verifies the Bearer access token, confirms the
 * session it was minted for is still live, and attaches a typed
 * `req.auth = { userId, orgId, sid }`. Rejects with 401 + `WWW-Authenticate: Bearer`
 * (which tells the SPA to attempt a refresh).
 *
 * The session check is what makes "sign out this device" real: a JWT cannot be
 * un-issued, so without it a revoked device stays fully usable until its access token
 * expires. It costs one cached primary-key read — see `session-state.ts`. Tokens with
 * no `sid` claim (minted before the claim existed) skip the check and simply age out;
 * every path that mints a token today binds one.
 *
 * The DB context (user, org, membership) is still loaded lazily by
 * `loadUserOrg`/the permission guards, not here.
 */
export const authGuard: RequestHandler = async (req, _res, next) => {
  try {
    const token = bearerToken(req);
    if (!token) throw new UnauthorizedError('Not authenticated');
    const payload = verifyAccessToken(token);
    if (payload.sid != null) await assertSessionLive(payload.sid);
    req.auth = { userId: payload.sub, orgId: payload.org_id ?? null, sid: payload.sid ?? null };
    next();
  } catch (err) {
    next(err);
  }
};
