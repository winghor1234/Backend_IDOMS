import { jest } from '@jest/globals';
import request from 'supertest';
import type { Express } from 'express';
import { createApp } from '@/app';
import { auditWriteRepository } from '@/common/audit';
import { authRepository } from '@/modules/auth/auth.repository';
import { meRepository } from '@/modules/me/me.repository';
import { hashPassword } from '@/common/utils/password';
import { signAccessToken } from '@/common/utils/token';
import { closeServer, listenOnLoopback, type Server } from './support/http-server';

/**
 * `POST /me/change-password` on the wire: a new password that misses the tenant policy is a 422
 * on `body.new_password`, answered before the current password is even looked at. The portal
 * shows that 422's message under its "New password" field — in Settings and in the
 * first-sign-in gate, where it used to be possible to swap an admin-set password for `12345678`.
 *
 * Infra-free: the token carries no `sid`, so `authGuard` reads no session row, and the two
 * repository calls the service makes are stubbed — as is the audit write, which a successful
 * change flushes after the response. `accountChangeLimiter` allows 10 requests a minute per
 * actor and jest gives each file its own in-memory store; this file spends 5.
 */
describe('POST /me/change-password — new password policy', () => {
  let app: Express;
  let server: Server;
  const token = signAccessToken(7n, 2n);
  const findUserById = jest.spyOn(meRepository, 'findUserById');
  const setPassword = jest.spyOn(authRepository, 'setPassword');
  const appendAudit = jest.spyOn(auditWriteRepository, 'appendMany');

  const post = (body: Record<string, unknown>) =>
    request(server).post('/api/v1/me/change-password').set('Authorization', `Bearer ${token}`).send(body);

  beforeAll(async () => {
    app = createApp();
    server = await listenOnLoopback(app);
    // A current password set before the policy existed — it must still prove who you are.
    const password_hash = await hashPassword('1234');
    findUserById.mockResolvedValue({ id: 7n, password_hash } as Awaited<ReturnType<typeof meRepository.findUserById>>);
    setPassword.mockResolvedValue({} as Awaited<ReturnType<typeof authRepository.setPassword>>);
    appendAudit.mockResolvedValue(0);
  });

  afterEach(() => {
    findUserById.mockClear();
    setPassword.mockClear();
  });

  afterAll(async () => {
    await closeServer(server);
    findUserById.mockRestore();
    setPassword.mockRestore();
    appendAudit.mockRestore();
  });

  it.each([
    ['12345678', 'no letter'],
    ['abcdefgh', 'no digit'],
    ['Short12', '7 characters'],
  ])('422s %s (%s) on body.new_password without checking the current password', async (new_password) => {
    const res = await post({ current_password: '1234', new_password, revoke_other_sessions: false });

    expect(res.status).toBe(422);
    expect(res.body.code).toBe('validation_error');
    expect(res.body.detail.map((issue: { loc: string[] }) => issue.loc)).toEqual([['body', 'new_password']]);
    expect(findUserById).not.toHaveBeenCalled();
    expect(setPassword).not.toHaveBeenCalled();
  });

  it("sends the policy's own sentence as the issue message", async () => {
    const res = await post({ current_password: '1234', new_password: '12345678', revoke_other_sessions: false });

    expect(res.body.detail[0].msg).toBe('Password must include at least one letter and one digit');
  });

  it('changes the password once the new one meets the policy, whatever the current one looks like', async () => {
    const res = await post({ current_password: '1234', new_password: 'Mine5678', revoke_other_sessions: false });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ revoked_sessions: 0 });
    expect(setPassword).toHaveBeenCalledTimes(1);
    expect(setPassword).toHaveBeenCalledWith(7n, expect.any(String));
  });
});
