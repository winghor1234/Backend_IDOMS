import { jest } from '@jest/globals';
import request from 'supertest';
import type { Express } from 'express';
import { createApp } from '@/app';
import { authRepository } from '@/modules/auth/auth.repository';
import { hashPassword } from '@/common/utils/password';
import { refreshTokenTtlSec, verifyRefreshToken } from '@/common/utils/token';
import { env } from '@/config/env';
import { closeServer, listenOnLoopback, type Server } from './support/http-server';

/**
 * "Keep me signed in", on the wire.
 *
 * `auth.test.ts` covers the service's arithmetic; this file covers what actually leaves the
 * server — the `Set-Cookie` header in particular, which no service-level test can see. The
 * cookie is the reason this file exists: whether an unticked sign-in produces a SESSION
 * cookie (no Max-Age, dies with the browser) or merely a short-lived one is decided by
 * `setRefreshCookie`, several layers below anything `auth.test.ts` exercises.
 *
 * `findUserBySignInId` and the session writes are stubbed so no database is reached; everything
 * after them — token signing, cookie serialisation, the response shape — is the real path.
 *
 * `loginLimiter` allows 5 requests per minute per IP across ALL login routes and jest gives
 * this file its own in-memory store — keep the total request count here under 5. It uses 3.
 */
describe('POST /api/v1/auth/login — remember_me and the refresh cookie', () => {
  let app: Express;
  let server: Server;
  const findUserBySignInId = jest.spyOn(authRepository, 'findUserBySignInId');
  const createSession = jest.spyOn(authRepository, 'createSession');
  const bindSessionToken = jest.spyOn(authRepository, 'bindSessionToken');
  const touchLastLogin = jest.spyOn(authRepository, 'touchLastLogin');

  beforeAll(async () => {
    app = createApp();
    server = await listenOnLoopback(app);
    const password_hash = await hashPassword('Password123');
    findUserBySignInId.mockResolvedValue({
      id: 1n,
      password_hash,
      status: 'ACTIVE',
      name: 'Owner',
      email: 'owner@demo.test',
      organization_members: [{ organization_id: 2n, accepted_at: new Date() }],
    } as never);
    createSession.mockResolvedValue({ id: 3n } as never);
    bindSessionToken.mockResolvedValue({} as never);
    touchLastLogin.mockResolvedValue({} as never);
  });

  afterAll(async () => {
    await closeServer(server);
    findUserBySignInId.mockRestore();
    createSession.mockRestore();
    bindSessionToken.mockRestore();
    touchLastLogin.mockRestore();
  });

  /** One sign-in, reduced to the three things that carry the chosen lifetime. */
  async function signIn(body: Record<string, unknown>) {
    const res = await request(server).post('/api/v1/auth/login').send(body);
    expect(res.status).toBe(200);

    const cookie = (res.headers['set-cookie'] as unknown as string[]).find((c) =>
      c.startsWith(`${env.REFRESH_COOKIE_NAME}=`),
    );
    if (!cookie) throw new Error('no refresh cookie was set');

    const maxAge = /Max-Age=(\d+)/i.exec(cookie);
    const [{ expiresAt }] = createSession.mock.calls.at(-1) as [{ expiresAt: Date }];

    return {
      cookie,
      cookieMaxAgeSec: maxAge ? Number(maxAge[1]) : null,
      rowTtlSec: Math.round((expiresAt.getTime() - Date.now()) / 1000),
      jwtTtlSec: refreshTokenTtlSec(verifyRefreshToken(res.body.refresh_token as string)),
      body: res.body as Record<string, unknown>,
    };
  }

  it('leaves an older client (no remember_me field) on exactly today’s lifetime', async () => {
    const r = await signIn({ email: 'owner@demo.test', password: 'Password123' });

    expect(r.jwtTtlSec).toBe(env.refreshTtlSec);
    expect(r.rowTtlSec).toBeCloseTo(env.refreshTtlSec, -1);
    expect(r.cookieMaxAgeSec).toBe(env.refreshTtlSec);
    // `expires_in` is the ACCESS token's lifetime and is deliberately untouched by any of
    // this — a client reading it as the session length would be wrong before and after.
    expect(r.body.expires_in).toBe(env.accessTtlSec);
  });

  it('gives a ticked sign-in the long window, cookie included', async () => {
    const r = await signIn({ email: 'owner@demo.test', password: 'Password123', remember_me: true });

    expect(r.jwtTtlSec).toBe(env.rememberTtlSec);
    expect(r.rowTtlSec).toBeCloseTo(env.rememberTtlSec, -1);
    expect(r.cookieMaxAgeSec).toBe(env.rememberTtlSec);
  });

  it('gives an unticked sign-in the short window and a cookie with NO Max-Age', async () => {
    const r = await signIn({ email: 'owner@demo.test', password: 'Password123', remember_me: false });

    expect(r.jwtTtlSec).toBe(env.shortTtlSec);
    expect(r.rowTtlSec).toBeCloseTo(env.shortTtlSec, -1);
    // Both attributes must be absent. A cookie carrying either one survives browser close,
    // which is precisely what unticking the box is asking not to happen.
    expect(r.cookieMaxAgeSec).toBeNull();
    expect(r.cookie).not.toMatch(/Max-Age/i);
    expect(r.cookie).not.toMatch(/Expires=/i);
    // The rest of the cookie's hardening is unchanged.
    expect(r.cookie).toMatch(/HttpOnly/i);
    expect(r.cookie).toMatch(/SameSite=Strict/i);
  });
});
