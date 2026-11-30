import { jest } from '@jest/globals';
import request from 'supertest';
import type { Express } from 'express';
import { createApp } from '@/app';
import { authRepository } from '@/modules/auth/auth.repository';
import { hashPassword } from '@/common/utils/password';
import { closeServer, listenOnLoopback, type Server } from './support/http-server';

/**
 * Infra-free characterization of what a FAILED sign-in puts on the wire.
 *
 * This is the contract every frontend's login form reads. It was previously covered only
 * at the service level (`auth.test.ts` asserts the thrown error CLASS), which cannot catch
 * a regression in the status code or body shape — and a client that never receives a
 * usable 401 body shows the user nothing at all.
 *
 * `findUserBySignInId` is stubbed so no database is reached; everything after it (bcrypt
 * compare, the thrown UnauthorizedError, the global errorHandler) is the real code path.
 *
 * `loginLimiter` allows 5 requests per minute per IP across ALL login routes and jest
 * gives this file its own in-memory store — keep the total request count here under 5.
 */
describe('POST /api/v1/auth/login — failure contract', () => {
  let app: Express;
  let server: Server;
  const findUserBySignInId = jest.spyOn(authRepository, 'findUserBySignInId');

  beforeAll(async () => {
    app = createApp();
    server = await listenOnLoopback(app);
  });

  afterAll(async () => {
    await closeServer(server);
    findUserBySignInId.mockRestore();
  });

  it('401s an unknown email as { detail: "Invalid username/email or password", code: "unauthorized" }', async () => {
    findUserBySignInId.mockResolvedValue(null as never);

    const res = await request(server)
      .post('/api/v1/auth/login')
      .send({ email: 'nobody@demo.test', password: 'Password123' });

    expect(res.status).toBe(401);
    expect(res.body).toEqual({ detail: 'Invalid username/email or password', code: 'unauthorized' });
    expect(res.body.access_token).toBeUndefined();
  });

  it('401s a wrong password with the SAME body (no account enumeration)', async () => {
    const password_hash = await hashPassword('Password123');
    findUserBySignInId.mockResolvedValue({
      id: 1n,
      password_hash,
      status: 'ACTIVE',
      organization_members: [],
    } as never);

    const res = await request(server)
      .post('/api/v1/auth/login')
      .send({ email: 'owner@demo.test', password: 'definitely-wrong-1' });

    expect(res.status).toBe(401);
    expect(res.body).toEqual({ detail: 'Invalid username/email or password', code: 'unauthorized' });
  });

  it('403s an inactive user with a distinguishable reason', async () => {
    const password_hash = await hashPassword('Password123');
    findUserBySignInId.mockResolvedValue({
      id: 1n,
      password_hash,
      status: 'INACTIVE',
      organization_members: [],
    } as never);

    const res = await request(server)
      .post('/api/v1/auth/login')
      .send({ email: 'owner@demo.test', password: 'Password123' });

    expect(res.status).toBe(403);
    expect(res.body.code).toBe('forbidden');
    // The frontends surface this `detail` verbatim — "inactive" is not a wrong password,
    // and telling the user so is the whole point of keeping 403 separate from 401.
    expect(res.body.detail).toBe('User is inactive');
  });
});
