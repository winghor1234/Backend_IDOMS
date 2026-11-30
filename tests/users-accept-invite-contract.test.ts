import { jest } from '@jest/globals';
import request from 'supertest';
import type { Express } from 'express';
import { createApp } from '@/app';
import { usersRepository } from '@/modules/users/users.repository';
import { closeServer, listenOnLoopback, type Server } from './support/http-server';

/**
 * `POST /users/accept-invite` on the wire: a new password that misses the tenant policy is a
 * 422 on `body.password`, answered before the invite token is even looked up. This is the
 * public twin of `POST /auth/accept-invite` (already covered by its own schema), reached
 * separately by the admin portal's accept-invite page — see `tests/me-change-password-contract.test.ts`
 * for the sibling regression this mirrors.
 *
 * Infra-free: the route carries no auth (the invitee isn't signed in yet), and the one
 * repository call `authService.acceptInvite` would otherwise make first — looking up the
 * invite by its token hash — is stubbed so a validation regression fails the assertion below
 * instead of reaching for a database this suite doesn't have.
 *
 * Budget: `registerLimiter` allows 10 requests per hour per IP and jest gives each file its
 * own in-memory store; this file spends 1.
 */
describe('POST /users/accept-invite — password policy', () => {
  let app: Express;
  let server: Server;
  const findByInviteTokenHash = jest.spyOn(usersRepository, 'findByInviteTokenHash');

  const post = (body: Record<string, unknown>) => request(server).post('/api/v1/users/accept-invite').send(body);

  beforeAll(async () => {
    app = createApp();
    server = await listenOnLoopback(app);
    findByInviteTokenHash.mockResolvedValue(null);
  });

  afterEach(() => {
    findByInviteTokenHash.mockClear();
  });

  afterAll(async () => {
    await closeServer(server);
    findByInviteTokenHash.mockRestore();
  });

  it('422s a weak password on body.password without looking up the invite', async () => {
    const res = await post({ token: 'some-invite-token', password: '12345678' });

    expect(res.status).toBe(422);
    expect(res.body.code).toBe('validation_error');
    expect(res.body.detail.map((issue: { loc: string[] }) => issue.loc)).toEqual([['body', 'password']]);
    expect(findByInviteTokenHash).not.toHaveBeenCalled();
  });
});
