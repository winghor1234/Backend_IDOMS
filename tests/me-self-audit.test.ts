import { jest } from '@jest/globals';
import request from 'supertest';
import type { Express } from 'express';
import { createApp } from '@/app';
import { type PendingAuditRow, auditWriteRepository } from '@/common/audit';
import { hashPassword } from '@/common/utils/password';
import { signAccessToken } from '@/common/utils/token';
import { meRepository } from '@/modules/me/me.repository';
import { closeServer, listenOnLoopback, type Server } from './support/http-server';

type UserRow = NonNullable<Awaited<ReturnType<typeof meRepository.findUserById>>>;

/**
 * A self-service change end to end: the audit row that `PUT /me/username` actually writes.
 *
 * `/me` runs `authGuard` alone, so these requests never carry an org context — and the recorder
 * reads "signed in, no org context" as platform staff. Before the fix, a person's own change was
 * written as a nameless staff action with no org, which no org's Activity showed. This drives the
 * real route, controller, service and recorder, and inspects what reaches the audit write.
 *
 * Infra-free, like `me-change-password-contract.test.ts`: the tokens carry no `sid`, so
 * `authGuard` reads no session row; the repository calls the service makes are stubbed, and so is
 * the write itself. `accountChangeLimiter` allows 10 requests a minute per actor; this spends 2.
 */
describe('PUT /me/username — the audit row it writes', () => {
  let app: Express;
  let server: Server;
  const findUserById = jest.spyOn(meRepository, 'findUserById');
  const findUserByUsername = jest.spyOn(meRepository, 'findUserByUsername');
  const updateUser = jest.spyOn(meRepository, 'updateUser');
  const appendMany = jest.spyOn(auditWriteRepository, 'appendMany');

  beforeAll(async () => {
    app = createApp();
    server = await listenOnLoopback(app);
    const account = {
      id: 7n,
      name: null,
      username: 'noy',
      email: 'noy@demo.test',
      avatar_url: null,
      password_hash: await hashPassword('CurrentPass1'),
    } as unknown as UserRow;
    findUserById.mockResolvedValue(account);
    findUserByUsername.mockResolvedValue(null);
    updateUser.mockImplementation(async (_id, data) => ({ ...account, ...data }) as UserRow);
    appendMany.mockResolvedValue(1);
  });

  afterAll(async () => {
    await closeServer(server);
    findUserById.mockRestore();
    findUserByUsername.mockRestore();
    updateUser.mockRestore();
    appendMany.mockRestore();
  });

  /** Rename `noy` → `noy.k` with a token for `orgId`, and hand back the row the flush wrote. */
  async function renameWith(orgId: bigint | null): Promise<PendingAuditRow> {
    const res = await request(server)
      .put('/api/v1/me/username')
      .set('Authorization', `Bearer ${signAccessToken(7n, orgId)}`)
      .send({ username: 'noy.k', current_password: 'CurrentPass1' });
    expect(res.status).toBe(200);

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
    expect(await renameWith(2n)).toMatchObject({
      organization_id: 2n,
      actor_type: 'USER',
      actor_user_id: 7n,
      actor_name: 'noy',
      actor_email: 'noy@demo.test',
      is_staff_action: false,
      action: 'UPDATE',
      entity_type: 'user',
      entity_id: '7',
      entity_label: 'noy.k',
      changes: [{ field: 'username', from: 'noy', to: 'noy.k' }],
      endpoint_path: '/api/v1/me/username',
      status_code: 200,
    });
  });

  it('with a token that names no org, is still the person — in no org, and not staff', async () => {
    expect(await renameWith(null)).toMatchObject({
      organization_id: null,
      actor_type: 'USER',
      actor_user_id: 7n,
      is_staff_action: false,
    });
  });
});
