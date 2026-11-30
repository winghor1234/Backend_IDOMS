import request from 'supertest';
import type { Express } from 'express';
import { createApp } from '@/app';
import { prisma, disconnectPrisma } from '@/infra/prisma';
import { signAccessToken, verifyAccessToken } from '@/common/utils/token';
import { generateOpaqueToken } from '@/access/tokens';
import { closeServer, listenOnLoopback, type Server } from './support/http-server';

/**
 * Removing someone from a shop must take that shop away from them: the sessions they already
 * hold, the refresh behind those sessions, and their next sign-in. It must not touch any OTHER
 * shop they work at. Before the fix a removal only stamped `deleted_at`. The membership lookup
 * behind `authGuard` didn't filter on it, so the removed member's token kept working, refresh
 * kept minting new ones, and a fresh password sign-in could land them straight back in.
 *
 * Fixture: a username-only member who also belongs to a second org. They are created through
 * "set a password now", so that path runs against a real database too. They get one session per
 * shop: the first from a plain sign-in (their only membership at that point), the second from
 * accept-invite, which is the one route that issues a session for a chosen org. Then the demo
 * owner removes them from the demo shop.
 *
 * Real DB, gated like the other e2e suites. Budget: 4 of `loginLimiter`'s 5 per minute and 1 of
 * `registerLimiter`'s 10 per hour. Jest gives each file its own limiter store.
 */
const describeIntegration = process.env.RUN_INTEGRATION ? describe : describe.skip;
const RUN = String(Date.now()).slice(-7);
const PASSWORD = 'MemberPass123';

describeIntegration('Removing a member ends their access to that shop only (integration)', () => {
  let app: Express;
  let server: Server;
  let demoOrgId: bigint;
  let otherOrgId: bigint;
  let memberRoleId: bigint;
  let userId: bigint | undefined;
  const username = `removal.${RUN}`;
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
  const orgOf = (accessToken: string) => verifyAccessToken(accessToken).org_id;

  beforeAll(async () => {
    app = createApp();
    server = await listenOnLoopback(app);
    const demo = await prisma.organization.findUnique({ where: { slug: 'demo' } });
    if (!demo) throw new Error('demo org is not seeded — run the dev seed');
    demoOrgId = demo.id;
    const other = await prisma.organization.findFirst({
      where: { id: { not: demoOrgId }, deleted_at: null },
      orderBy: { id: 'asc' },
    });
    if (!other) throw new Error('a second org is needed — the "other shop" of this test');
    otherOrgId = other.id;
    const role = await prisma.role.findFirst({ where: { name: 'Member', is_system: true } });
    if (!role) throw new Error('system role "Member" is not seeded');
    memberRoleId = role.id;
  });

  afterAll(async () => {
    await closeServer(server);
    // Sessions and memberships cascade from the user row.
    if (userId !== undefined)
      await prisma.user.delete({ where: { id: userId } }).catch(() => undefined);
    await disconnectPrisma();
  });

  it('revokes the removed shop, keeps the other one, and never signs them back in to it', async () => {
    const owner = await request(server)
      .post('/api/v1/auth/login')
      .send({ identifier: 'owner@demo.test', password: 'Password123' });
    expect(owner.status).toBe(200);
    const ownerToken = owner.body.access_token as string;

    // "Set a password now", username only: the account is live at once, with no invite link.
    const created = await request(server)
      .post('/api/v1/users')
      .set(auth(ownerToken))
      .send({
        username,
        name: 'Removal Probe',
        role_id: String(memberRoleId),
        credential: 'password',
        password: PASSWORD,
        must_change_password: false,
      });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ credential: 'password', invite_token: null });
    expect(created.body.user).toMatchObject({ email: null, username });
    userId = BigInt(created.body.user.id);

    // Shop 1 (demo): a plain sign-in, by username, while it is their only membership.
    const signIn = await request(server)
      .post('/api/v1/auth/login')
      .send({ identifier: username, password: PASSWORD });
    expect(signIn.status).toBe(200);
    const demoAccess = signIn.body.access_token as string;
    const demoRefresh = signIn.body.refresh_token as string;
    expect(orgOf(demoAccess)).toBe(demoOrgId);

    // Shop 2: a pending membership plus the invite they accept with their existing password.
    const invite = generateOpaqueToken();
    await prisma.organizationMember.create({
      data: {
        user_id: userId,
        organization_id: otherOrgId,
        role_id: memberRoleId,
        invitation_token_hash: invite.hash,
        invitation_expires_at: new Date(Date.now() + 60 * 60_000),
      },
    });
    const accepted = await request(server)
      .post('/api/v1/auth/accept-invite')
      .send({ token: invite.token, password: PASSWORD });
    expect(accepted.status).toBe(201);
    // The hand-off to a pre-filled sign-in form.
    expect(accepted.body.username).toBe(username);
    const otherAccess = accepted.body.access_token as string;
    expect(orgOf(otherAccess)).toBe(otherOrgId);

    expect((await request(server).get('/api/v1/me').set(auth(demoAccess))).status).toBe(200);
    expect((await request(server).get('/api/v1/me').set(auth(otherAccess))).status).toBe(200);

    await request(server).delete(`/api/v1/users/${userId}`).set(auth(ownerToken)).expect(204);

    // The token they already hold for the demo shop is dead...
    expect((await request(server).get('/api/v1/me').set(auth(demoAccess))).status).toBe(401);
    // ...and so is the refresh that would mint the next one.
    const refreshed = await request(server)
      .post('/api/v1/auth/refresh')
      .send({ refresh_token: demoRefresh });
    expect(refreshed.status).toBe(401);
    // A token with no session behind it (the org-switch path mints those) has nothing to revoke.
    // What refuses it is the membership lookup behind every org-scoped route, which skips
    // removed rows.
    const sessionless = signAccessToken(userId, demoOrgId);
    expect((await request(server).get('/api/v1/me').set(auth(sessionless))).status).toBe(403);

    // The other shop is untouched.
    const stillThere = await request(server).get('/api/v1/me').set(auth(otherAccess));
    expect(stillThere.status).toBe(200);
    expect(String(stillThere.body.organization.id)).toBe(String(otherOrgId));

    // Signing in again lands in the shop they still belong to, never the one they left.
    const again = await request(server)
      .post('/api/v1/auth/login')
      .send({ identifier: username, password: PASSWORD });
    expect(again.status).toBe(200);
    expect(orgOf(again.body.access_token as string)).toBe(otherOrgId);

    // The check above can pass by luck: with two memberships, sign-in takes whichever row the
    // database returns first, and a soft-deleted row often sorts last. With every membership
    // removed there is no luck involved. A sign-in that still saw removed rows would land in one
    // of them, and the correct answer is no shop at all.
    await prisma.organizationMember.updateMany({
      where: { user_id: userId, organization_id: otherOrgId },
      data: { deleted_at: new Date() },
    });
    const orphaned = await request(server)
      .post('/api/v1/auth/login')
      .send({ identifier: username, password: PASSWORD });
    expect(orphaned.status).toBe(200);
    expect(orgOf(orphaned.body.access_token as string)).toBeNull();
  });
});
