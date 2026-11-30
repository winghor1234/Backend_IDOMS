import { jest } from '@jest/globals';
import request from 'supertest';
import type { Express } from 'express';
import { createApp } from '@/app';
import { type PendingAuditRow, auditWriteRepository } from '@/common/audit';
import { signAccessToken } from '@/common/utils/token';
import { authRepository } from '@/modules/auth/auth.repository';
import { closeServer, listenOnLoopback, type Server } from './support/http-server';

type UserRow = NonNullable<Awaited<ReturnType<typeof authRepository.findUserById>>>;

/**
 * Signing yourself out everywhere, end to end: the audit row that `POST /auth/logout-all` writes.
 *
 * The route runs `authGuard` alone, so these requests never carry an org context — and the
 * recorder reads "signed in, no org context" as platform staff. Before the fix, the sign-out was
 * written as a nameless staff action with no org, which no org's Activity showed. This drives the
 * real route, controller, service and recorder, and inspects what reaches the audit write. It is
 * the test that catches the controller dropping the token's org.
 *
 * Infra-free, like `me-self-audit.test.ts`: the tokens carry no `sid`, so `authGuard` reads no
 * session row; the two repository calls the service makes are stubbed, and so is the write itself.
 */
describe('POST /auth/logout-all — the audit row it writes', () => {
  let app: Express;
  let server: Server;
  const revokeAllForUser = jest.spyOn(authRepository, 'revokeAllForUser');
  const findUserById = jest.spyOn(authRepository, 'findUserById');
  const appendMany = jest.spyOn(auditWriteRepository, 'appendMany');

  beforeAll(async () => {
    app = createApp();
    server = await listenOnLoopback(app);
    revokeAllForUser.mockResolvedValue({ count: 2 });
    findUserById.mockResolvedValue({
      id: 7n,
      name: null,
      username: 'noy',
      email: 'noy@demo.test',
    } as unknown as UserRow);
    appendMany.mockResolvedValue(1);
  });

  afterAll(async () => {
    await closeServer(server);
    revokeAllForUser.mockRestore();
    findUserById.mockRestore();
    appendMany.mockRestore();
  });

  /** Sign out everywhere with a token for `orgId`, and hand back the row the flush wrote. */
  async function logoutAllWith(orgId: bigint | null): Promise<PendingAuditRow> {
    const res = await request(server)
      .post('/api/v1/auth/logout-all')
      .set('Authorization', `Bearer ${signAccessToken(7n, orgId)}`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ revoked_count: 2 });
    expect(revokeAllForUser).toHaveBeenCalledWith(7n, 'LOGOUT_ALL');

    // The flush runs once the response has finished — deliberately off the request's path.
    for (let i = 0; i < 100 && appendMany.mock.calls.length === 0; i++) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    expect(appendMany).toHaveBeenCalledTimes(1);
    const [rows] = appendMany.mock.calls[0]!;
    expect(rows).toHaveLength(1);
    return rows[0]!;
  }

  it('is the person, in the org they are signed in to — not a nameless staff action', async () => {
    expect(await logoutAllWith(2n)).toMatchObject({
      organization_id: 2n,
      actor_type: 'USER',
      actor_user_id: 7n,
      actor_name: 'noy',
      actor_email: 'noy@demo.test',
      is_staff_action: false,
      action: 'LOGOUT',
      severity: 'NOTICE',
      entity_type: 'session',
      new_value: { sessions_revoked: 2, scope: 'all_devices' },
      endpoint_path: '/api/v1/auth/logout-all',
      status_code: 200,
    });
  });

  it('with a token that names no org, is still the person — in no org, and not staff', async () => {
    expect(await logoutAllWith(null)).toMatchObject({
      organization_id: null,
      actor_type: 'USER',
      actor_user_id: 7n,
      is_staff_action: false,
    });
  });
});
