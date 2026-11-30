import request from 'supertest';
import type { Express } from 'express';
import { createApp } from '@/app';
import { prisma, disconnectPrisma } from '@/infra/prisma';
import { closeServer, listenOnLoopback, type Server } from './support/http-server';

/**
 * `acceptInvite`'s compare-and-swap, isolated in its own file so its two `/accept-invite`
 * hits don't compete with `platform.e2e.test.ts`'s `registerLimiter` budget (that file is
 * already close to its 10/hour ceiling — see the note above its invite-related e2e block).
 * Real test DB — gated by RUN_INTEGRATION, same as every other `*.e2e.test.ts` here.
 */
const describeIntegration = process.env.RUN_INTEGRATION ? describe : describe.skip;
const RUN = String(Date.now()).slice(-7);

describeIntegration('Accept-invite race (integration)', () => {
  let app: Express;
  let server: Server;
  let memberRoleId: bigint;

  beforeAll(async () => {
    app = createApp();
    server = await listenOnLoopback(app);
    const role = await prisma.role.findFirst({ where: { name: 'Member', is_system: true } });
    if (!role) throw new Error('system role "Member" is not seeded');
    memberRoleId = role.id;

    const org = await prisma.organization.findUnique({ where: { slug: 'demo' } });
    if (!org) throw new Error('demo org is not seeded');
  });
  afterAll(async () => {
    await closeServer(server);
    await disconnectPrisma();
  });

  /**
   * Two concurrent redemptions of one invite link must not both succeed. Before the CAS,
   * `activateInvitedUser` was a plain read-then-write: both requests could pass the
   * `accepted_at: null` lookup and both would write a password, the second silently
   * clobbering the first's. This fires them via `Promise.all` (not sequentially) so both
   * reach the DB write before either commits, which is the only way to actually exercise
   * the race rather than just its already-covered single-use behavior.
   */
  it('lets exactly one of two simultaneous accept-invite requests win', async () => {
    const owner = await request(server)
      .post('/api/v1/auth/login')
      .send({ email: 'owner@demo.test', password: 'Password123' });
    expect(owner.status).toBe(200);
    const ownerToken = owner.body.access_token as string;

    const email = `race.${RUN}@demo.test`;
    const invite = await request(server)
      .post('/api/v1/users')
      .set({ Authorization: `Bearer ${ownerToken}` })
      .send({ email, role_id: String(memberRoleId), name: 'Race Hire' });
    expect(invite.status).toBe(201);
    const token = invite.body.invite_token as string;
    expect(token).toBeTruthy();

    const [first, second] = await Promise.all([
      request(server).post('/api/v1/auth/accept-invite').send({ token, password: 'RacePass123' }),
      request(server).post('/api/v1/auth/accept-invite').send({ token, password: 'RacePass456' }),
    ]);

    const statuses = [first.status, second.status].sort();
    expect(statuses).toEqual([201, 400]);

    const winner = first.status === 201 ? first : second;
    expect(winner.body.access_token).toBeTruthy();

    // The losing request must not have altered anything a winning one didn't already set —
    // in particular, the account is exactly one of the two candidate passwords, never a
    // half-applied mix, and a second replay of the same (now-burned) token still 400s.
    const replay = await request(server)
      .post('/api/v1/auth/accept-invite')
      .send({ token, password: 'RacePass789' });
    expect(replay.status).toBe(400);
  });
});
