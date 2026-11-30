import { jest } from '@jest/globals';
import request from 'supertest';
import type { Express } from 'express';
import { createApp } from '@/app';
import { webauthnRepository } from '@/modules/auth/webauthn/webauthn.repository';
import { closeServer, listenOnLoopback, type Server } from './support/http-server';

/**
 * What biometric sign-in puts on the wire when it fails.
 *
 * This contract is load-bearing on the client in a way the other auth routes' is not: both
 * SPAs list `/auth/webauthn/login` as an auth-handshake URL so a 401 here is shown in the
 * form rather than treated as a dead session. If the status or the `code` drifts, the
 * failure mode is not a bad message — it is the app hard-navigating to /login and throwing
 * the error away before anyone reads it.
 *
 * Only the repository is stubbed; validation, the service, and the global errorHandler are
 * the real code path. `webauthnLoginLimiter` allows 20/min per IP, so unlike the password
 * login contract there is headroom here.
 */
describe('POST /api/v1/auth/webauthn/login/verify — failure contract', () => {
  let app: Express;
  let server: Server;
  const consumeChallenge = jest.spyOn(webauthnRepository, 'consumeChallenge');
  const findByCredentialId = jest.spyOn(webauthnRepository, 'findByCredentialId');

  const clientDataJSON = Buffer.from(
    JSON.stringify({ type: 'webauthn.get', challenge: 'ch', origin: 'http://localhost:3100' }),
  ).toString('base64url');
  const authenticatorData = Buffer.from(new Uint8Array(37)).toString('base64url');

  const body = {
    response: {
      id: 'Y3JlZC1pZA',
      rawId: 'Y3JlZC1pZA',
      type: 'public-key',
      response: { clientDataJSON, authenticatorData, signature: 'c2ln' },
      clientExtensionResults: {},
    },
  };

  beforeAll(async () => {
    app = createApp();
    server = await listenOnLoopback(app);
  });

  afterAll(async () => {
    await closeServer(server);
    consumeChallenge.mockRestore();
    findByCredentialId.mockRestore();
  });

  it('400s a spent or expired challenge as { detail, code: "webauthn_challenge_expired" }', async () => {
    // Prisma's `delete` throws when the row is gone — the single-use guarantee firing.
    consumeChallenge.mockRejectedValue(new Error('P2025') as never);

    const res = await request(server).post('/api/v1/auth/webauthn/login/verify').send(body);

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('webauthn_challenge_expired');
    expect(typeof res.body.detail).toBe('string');
  });

  it('401s an unknown credential as { detail, code: "webauthn_verification_failed" }', async () => {
    consumeChallenge.mockResolvedValue({
      purpose: 'AUTHENTICATION',
      user_id: null,
      expires_at: new Date(Date.now() + 60_000),
    } as never);
    findByCredentialId.mockResolvedValue(null as never);

    const res = await request(server).post('/api/v1/auth/webauthn/login/verify').send(body);

    expect(res.status).toBe(401);
    // One code for every failure mode: an attacker must not learn whether the credential
    // was unknown, the signature bad, or the origin wrong.
    expect(res.body.code).toBe('webauthn_verification_failed');
    expect(res.headers['set-cookie']).toBeUndefined();
  });

  it('422s a structurally invalid ceremony body rather than reaching the crypto', async () => {
    const res = await request(server)
      .post('/api/v1/auth/webauthn/login/verify')
      .send({ response: { id: 'not base64url!!', type: 'public-key' } });

    expect(res.status).toBe(422);
    expect(res.body.code).toBe('validation_error');
    expect(Array.isArray(res.body.detail)).toBe(true);
  });
});
