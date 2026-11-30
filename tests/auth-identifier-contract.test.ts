import { jest } from '@jest/globals';
import request from 'supertest';
import type { Express } from 'express';
import { createApp } from '@/app';
import { authRepository } from '@/modules/auth/auth.repository';
import { webauthnRepository } from '@/modules/auth/webauthn/webauthn.repository';
import { hashPassword } from '@/common/utils/password';
import { closeServer, listenOnLoopback, type Server } from './support/http-server';

/**
 * The sign-in ID on the wire: `identifier` (a username or an email), and the legacy `email`
 * field that clients still running a cached bundle keep sending.
 *
 * Its own file rather than more cases in `auth-login-contract.test.ts`: `loginLimiter` allows
 * 5 requests per minute per IP across ALL login routes, jest gives each file its own in-memory
 * store, and that file already spends 3. This one spends 4 on `/auth/login`. The passkey
 * options call has its own bucket (`webauthnLoginLimiter`, 20/min).
 *
 * Only the repositories are stubbed; validation, the service and the errorHandler are real.
 */
describe('sign-in ID — username or email, new field or legacy', () => {
  let app: Express;
  let server: Server;
  const findUserBySignInId = jest.spyOn(authRepository, 'findUserBySignInId');
  const createSession = jest.spyOn(authRepository, 'createSession');
  const bindSessionToken = jest.spyOn(authRepository, 'bindSessionToken');
  const touchLastLogin = jest.spyOn(authRepository, 'touchLastLogin');
  const listBySignInId = jest.spyOn(webauthnRepository, 'listBySignInId');
  const createChallenge = jest.spyOn(webauthnRepository, 'createChallenge');

  beforeAll(async () => {
    app = createApp();
    server = await listenOnLoopback(app);
    const password_hash = await hashPassword('Password123');
    findUserBySignInId.mockResolvedValue({
      id: 7n,
      password_hash,
      status: 'ACTIVE',
      name: null,
      username: 'noy.test',
      email: null,
      mfa_enabled: false,
      organization_members: [{ organization_id: 2n, accepted_at: new Date() }],
    } as never);
    createSession.mockResolvedValue({ id: 3n } as never);
    bindSessionToken.mockResolvedValue({} as never);
    touchLastLogin.mockResolvedValue({} as never);
    listBySignInId.mockResolvedValue([] as never);
    createChallenge.mockResolvedValue({} as never);
  });

  afterAll(async () => {
    await closeServer(server);
    for (const spy of [
      findUserBySignInId,
      createSession,
      bindSessionToken,
      touchLastLogin,
      listBySignInId,
      createChallenge,
    ]) {
      spy.mockRestore();
    }
  });

  it('signs in with a username in `identifier`, looked up lowercased', async () => {
    const res = await request(server)
      .post('/api/v1/auth/login')
      .send({ identifier: 'Noy.Test', password: 'Password123' });

    expect(res.status).toBe(200);
    expect(res.body.access_token).toBeTruthy();
    expect(findUserBySignInId).toHaveBeenCalledWith('noy.test');
  });

  it('still accepts the legacy `email` field (a cached till bundle)', async () => {
    const res = await request(server)
      .post('/api/v1/auth/login')
      .send({ email: 'noy.test', password: 'Password123' });

    expect(res.status).toBe(200);
    expect(findUserBySignInId).toHaveBeenCalledWith('noy.test');
  });

  it('prefers `identifier` when a body carries both', async () => {
    const res = await request(server)
      .post('/api/v1/auth/login')
      .send({ identifier: 'noy.test', email: 'someone@else.test', password: 'Password123' });

    expect(res.status).toBe(200);
    expect(findUserBySignInId).toHaveBeenCalledWith('noy.test');
  });

  it('422s a body with neither field, before any lookup', async () => {
    const res = await request(server).post('/api/v1/auth/login').send({ password: 'Password123' });

    expect(res.status).toBe(422);
    expect(findUserBySignInId).not.toHaveBeenCalled();
  });

  it('answers passkey options for an EMPTY body — the discoverable-passkey tap', async () => {
    const res = await request(server).post('/api/v1/auth/webauthn/login/options').send({});

    expect(res.status).toBe(200);
    expect(typeof res.body.challenge).toBe('string');
    // No hint → no per-account lookup at all.
    expect(listBySignInId).not.toHaveBeenCalled();
  });

  it('uses a username hint for passkey options, from either field', async () => {
    await request(server)
      .post('/api/v1/auth/webauthn/login/options')
      .send({ identifier: 'noy.test' })
      .expect(200);
    await request(server)
      .post('/api/v1/auth/webauthn/login/options')
      .send({ email: 'noy.test' })
      .expect(200);

    expect(listBySignInId).toHaveBeenNthCalledWith(1, 'noy.test');
    expect(listBySignInId).toHaveBeenNthCalledWith(2, 'noy.test');
  });
});
