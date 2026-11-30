import { jest } from '@jest/globals';
import request from 'supertest';
import type { Express } from 'express';
import { prisma, disconnectPrisma } from '@/infra/prisma';
import { env } from '@/config/env';
import { closeServer, listenOnLoopback, type Server } from './support/http-server';

/**
 * The Phase 3 guarantee, proven against a real database rather than by hand: `invite()`
 * writes the new user, the membership and the outbox row inside ONE transaction (see
 * `users.service.ts#invite` and `notify.email.ts`'s docblock), so a failure anywhere in
 * that sequence — including one AFTER the outbox insert has actually happened — must
 * roll back everything, not just leave the email unsent next to a live membership.
 *
 * `sendUserInvite` is mocked to call through to the REAL implementation (so a genuine
 * `notification_outbox` row is inserted via the transaction's own connection) and THEN
 * throw — the only way to force a failure at that exact point without editing production
 * code. Isolated in its own file: the mock replaces `notify.email` for every test in this
 * file's module registry, which would break any other suite relying on real delivery.
 */
const INJECTED_FAILURE = new Error('injected: simulated failure after outbox insert (rollback-proof test)');

// The REAL module is imported first and re-exported through the mock. Reaching for it from inside
// the factory (`jest.requireActual`) only works while a single importer links at a time: with two
// importers linking concurrently, the second factory call finds the first one's real load still
// in flight and Jest refuses the synchronous require ("currently being loaded by a concurrent
// import()"). That made this suite fail at load, even when skipped, as soon as the module graph
// changed shape.
const actual = await import('@/infra/notify/notify.email');

jest.unstable_mockModule('@/infra/notify/notify.email', () => ({
  ...actual,
  sendUserInvite: async (...args: Parameters<typeof actual.sendUserInvite>) => {
    await actual.sendUserInvite(...args);
    throw INJECTED_FAILURE;
  },
}));

// Dynamic + AFTER the mock above: `createApp` transitively wires `users.routes` →
// `users.service` → `notify.email`, and a static import would load the real module graph
// before the mock had a chance to register.
const { createApp } = await import('@/app');

const describeIntegration = process.env.RUN_INTEGRATION ? describe : describe.skip;
const RUN = String(Date.now()).slice(-7);

describeIntegration('Invite transaction rollback (integration)', () => {
  let app: Express;
  let server: Server;
  let memberRoleId: bigint;
  let demoOrgId: bigint;
  let ownerToken: string;
  const queueEnv = env as unknown as { NOTIFY_QUEUE: boolean };
  let ambientQueue: boolean;

  beforeAll(async () => {
    app = createApp();
    server = await listenOnLoopback(app);
    // Forced regardless of ambient .env: only the QUEUED path writes a real outbox row —
    // the deferred-inline path (NOTIFY_QUEUE=false) has no row to prove rolled back.
    ambientQueue = queueEnv.NOTIFY_QUEUE;
    queueEnv.NOTIFY_QUEUE = true;

    const org = await prisma.organization.findUnique({ where: { slug: 'demo' } });
    if (!org) throw new Error('demo org is not seeded — run the dev seed against the test DB');
    demoOrgId = org.id;

    const role = await prisma.role.findFirst({ where: { name: 'Member', is_system: true } });
    if (!role) throw new Error('system role "Member" is not seeded');
    memberRoleId = role.id;


    const owner = await request(server)
      .post('/api/v1/auth/login')
      .send({ email: 'owner@demo.test', password: 'Password123' });
    if (owner.status !== 200) throw new Error(`owner login failed: ${owner.status} ${JSON.stringify(owner.body)}`);
    ownerToken = owner.body.access_token as string;
  });

  afterAll(async () => {
    await closeServer(server);
    queueEnv.NOTIFY_QUEUE = ambientQueue;
    await disconnectPrisma();
  });

  it('rolls back the new user, the membership and the outbox row when the send fails after it is queued', async () => {
    const email = `rollback.${RUN}@demo.test`;

    const before = await prisma.notificationOutbox.count({
      where: { type: 'invite', organization_id: demoOrgId },
    });

    const res = await request(server)
      .post('/api/v1/users')
      .set({ Authorization: `Bearer ${ownerToken}` })
      .send({ email, role_id: String(memberRoleId), name: 'Rollback Hire' });

    // The injected failure surfaces as a plain 5xx — no typed HTTP error class throws it,
    // so the generic error handler is what answers (see errorHandler's docblock on why
    // that means no actionable detail reaches the client here, which is fine: this test
    // only cares that the request did NOT succeed).
    expect(res.status).toBeGreaterThanOrEqual(500);

    const after = await prisma.notificationOutbox.count({
      where: { type: 'invite', organization_id: demoOrgId },
    });
    expect(after).toBe(before);

    const user = await prisma.user.findUnique({ where: { email } });
    expect(user).toBeNull();

    const member = await prisma.organizationMember.findFirst({ where: { user: { email } } });
    expect(member).toBeNull();
  });
});
