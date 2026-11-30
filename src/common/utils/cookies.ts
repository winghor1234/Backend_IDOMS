import type { CookieOptions, Request, Response } from 'express';
import { env } from '@/config/env';

/**
 * Refresh-token cookie handling, matching the reference service exactly:
 * httpOnly, Secure (prod only), SameSite=strict, scoped to the auth path so it is
 * never sent to non-auth routes. Name/path come from env (default `refresh_token`
 * @ `/api/v1/auth`).
 */
function cookieOptions(): CookieOptions {
  return {
    httpOnly: true,
    secure: env.cookieSecure,
    sameSite: 'strict',
    path: env.REFRESH_COOKIE_PATH,
    ...(env.COOKIE_DOMAIN ? { domain: env.COOKIE_DOMAIN } : {}),
  };
}

/**
 * `maxAgeMs` has three meanings, matching the three states of `remember_me`:
 *
 *   undefined  not stated — use the global window, exactly as before this parameter existed.
 *              Every pre-existing call site takes this branch and is unchanged.
 *   a number   that lifetime.
 *   null       emit NO Max-Age at all, making this a true session cookie that the browser
 *              drops when it closes. Note `maxAge: undefined` would NOT do this — Express
 *              still serialises an attribute for an explicitly-set undefined in some
 *              versions — so the property is omitted from the object instead.
 *
 * Worth knowing while reading this: `readRefreshToken` below is body-first, and every
 * current SPA sends its own token, so this cookie is a fallback. What actually ends an
 * unticked session is the client storing its tokens in sessionStorage.
 */
export function setRefreshCookie(res: Response, token: string, maxAgeMs?: number | null): void {
  const maxAge = maxAgeMs === undefined ? env.refreshTtlSec * 1000 : maxAgeMs;
  res.cookie(env.REFRESH_COOKIE_NAME, token, {
    ...cookieOptions(),
    ...(maxAge === null ? {} : { maxAge }),
  });
}

export function clearRefreshCookie(res: Response): void {
  res.clearCookie(env.REFRESH_COOKIE_NAME, cookieOptions());
}

/**
 * Body-first, then cookie. All NAFRI SPAs share one backend origin, one cookie
 * name, and one cookie path, so the browser's `refresh_token` cookie is ambient
 * across apps: logging into any other NAFRI app overwrites it. A client that
 * tracks and sends its own refresh token (every current SPA does) must win over
 * that ambient cookie, or a later refresh can silently pick up a different
 * user's session. The cookie remains the fallback for clients that never had
 * a token to send (e.g. server-rendered/legacy flows).
 */
export function readRefreshToken(req: Request, bodyToken?: string | null): string | null {
  const cookie = (req.cookies as Record<string, string | undefined> | undefined)?.[env.REFRESH_COOKIE_NAME];
  return bodyToken ?? cookie ?? null;
}
