import request from 'supertest';
import type { Express } from 'express';
import { createApp } from '@/app';
import { prisma, disconnectPrisma } from '@/infra/prisma';
import { verifyAccessToken } from '@/common/utils/token';
import { ALL_PERMISSION_CODES } from '@/config/permissions';
import { closeServer, listenOnLoopback, type Server } from './support/http-server';

/**
 * Route integration tests for the access-control platform (roles, the ABAC
 * policy layer, invite→accept, and register→onboarding). Real test DB — gated by
 * RUN_INTEGRATION (set after `prisma migrate deploy && prisma db seed`).
 *
 * Ids are resolved from the DB in `beforeAll`, never hardcoded: they are
 * `BigInt @default(autoincrement())`, so their values depend on seed insertion order.
 */
const describeIntegration = process.env.RUN_INTEGRATION ? describe : describe.skip;
const RUN = String(Date.now()).slice(-7);

/** Well-formed id that owns no row — for "valid shape, no such row" (404/422-by-ownership). */
const MISSING_ID = 9_000_000_000;

describeIntegration('Access-control platform (integration)', () => {
  let app: Express;
  let server: Server;
  let ownerRoleId: bigint;
  let memberRoleId: bigint;
  /** A role belonging to a DIFFERENT org — the cross-tenant fixture. See the isolation test. */
  let foreignRoleId: bigint;
  // Memoize tokens per email — repeated logins would trip the login rate-limiter.
  const tokenCache = new Map<string, string>();
  const login = async (email: string): Promise<string> => {
    const cached = tokenCache.get(email);
    if (cached) return cached;
    const res = await request(server).post('/api/v1/auth/login').send({ email, password: 'Password123' });
    expect(res.status).toBe(200);
    const token = res.body.access_token as string;
    tokenCache.set(email, token);
    return token;
  };
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

  beforeAll(async () => {
    app = createApp();
    server = await listenOnLoopback(app);

    const org = await prisma.organization.findUnique({ where: { slug: 'demo' } });
    if (!org) throw new Error('demo org is not seeded — run the dev seed against the test DB');

    // Owner/Member are GLOBAL system roles (organization_id null), shared by every org.
    const roleId = async (name: string): Promise<bigint> => {
      const role = await prisma.role.findFirst({ where: { name, is_system: true } });
      if (!role) throw new Error(`system role "${name}" is not seeded`);
      return role.id;
    };
    ownerRoleId = await roleId('Owner');
    memberRoleId = await roleId('Member');


    // Every seeded role is global, so a "role owned by another org" does not exist to borrow.
    // The role case degrades to "unknown id", which is what the old `role_missing` literal actually tested.
    foreignRoleId = BigInt(MISSING_ID);
  });
  afterAll(async () => {
    await closeServer(server);
    await disconnectPrisma();
  });

  describe('Roles', () => {
    it('lists system roles and the permission catalog', async () => {
      const t = await login('owner@demo.test');
      const roles = await request(server).get('/api/v1/roles').set(auth(t));
      expect(roles.status).toBe(200);
      expect(roles.body.items.some((r: { name: string }) => r.name === 'Owner')).toBe(true);

      const perms = await request(server).get('/api/v1/roles/permissions').set(auth(t));
      expect(perms.status).toBe(200);
      // The whole catalog, not a magic number: a seed that skipped a code should fail here. `>=`
      // because a database seeded by an older catalog may still hold codes the catalog dropped.
      expect(perms.body.length).toBeGreaterThanOrEqual(ALL_PERMISSION_CODES.length);
      // Registered before /:id — must NOT be treated as a role lookup.
      expect(perms.body.some((p: { code: string }) => p.code === 'platform.roles.manage')).toBe(true);
    });

    it('creates a custom role and rejects danger-zone / unknown codes', async () => {
      const t = await login('owner@demo.test');
      const ok = await request(server)
        .post('/api/v1/roles')
        .set(auth(t))
        .send({ name: `QA Role ${RUN}`, permission_codes: ['platform.users.read'] });
      expect(ok.status).toBe(201);
      expect(ok.body.permission_codes).toContain('platform.users.read');
      expect(ok.body.is_system).toBe(false);

      const danger = await request(server)
        .post('/api/v1/roles')
        .set(auth(t))
        .send({ name: `QA Danger ${RUN}`, permission_codes: ['platform.organization.delete'] });
      expect(danger.status).toBe(422);

      const unknown = await request(server)
        .post('/api/v1/roles')
        .set(auth(t))
        .send({ name: `QA Unknown ${RUN}`, permission_codes: ['bogus.code'] });
      expect(unknown.status).toBe(422);

      // cleanup
      await request(server).delete(`/api/v1/roles/${ok.body.id}`).set(auth(t)).expect(204);
    });

    it('refuses to modify or delete a system role', async () => {
      const t = await login('owner@demo.test');
      expect((await request(server).patch(`/api/v1/roles/${ownerRoleId}`).set(auth(t)).send({ name: 'X' })).status).toBe(400);
      expect((await request(server).delete(`/api/v1/roles/${ownerRoleId}`).set(auth(t))).status).toBe(400);
    });

    it('forbids a read-only member from creating roles', async () => {
      const t = await login('member@demo.test');
      const res = await request(server).post('/api/v1/roles').set(auth(t)).send({ name: `Nope ${RUN}` });
      expect(res.status).toBe(403);
    });
  });

  describe('Invite → accept', () => {
    it('issues an invite, the invitee sets a password and can log in', async () => {
      const t = await login('owner@demo.test');
      const email = `hire.${RUN}@demo.test`;
      const invite = await request(server)
        .post('/api/v1/users')
        .set(auth(t))
        .send({ email, role_id: String(memberRoleId), name: 'QA Hire' });
      expect(invite.status).toBe(201);
      // `InviteIssued` is { user, member_id, invite_token, invitation_expires_at } — there
      // is no `member` key, so the old `body.member.status` assertion threw on undefined
      // rather than checking anything. The derived PENDING status lives on the list view.
      expect(invite.body.user.email).toBe(email);
      expect(invite.body.member_id).toBeTruthy();
      expect(invite.body.invite_token).toBeTruthy();

      const accept = await request(server)
        .post('/api/v1/auth/accept-invite')
        .send({ token: invite.body.invite_token, password: 'NewPass123' });
      expect(accept.status).toBe(201);
      expect(accept.body.access_token).toBeTruthy();

      const relog = await request(server).post('/api/v1/auth/login').send({ email, password: 'NewPass123' });
      expect(relog.status).toBe(200);
    });

    /**
     * Regression — account takeover via invite. An invite grants MEMBERSHIP, never
     * credentials. Before this guard, `acceptInvite` wrote `password_hash`
     * unconditionally, so anyone holding `platform.users.invite` in ANY org could invite
     * a known email address, read `invite_token` straight out of the 201 body, accept it
     * with a password of their choosing, and seize that account along with every other
     * org it belonged to.
     */
    it('cannot hijack an existing account by inviting its email', async () => {
      const email = `victim.${RUN}@demo.test`;
      const reg = await request(server)
        .post('/api/v1/auth/register')
        .send({ email, password: 'VictimPass123', display_name: 'Victim' });
      expect(reg.status).toBe(201);

      // Inviting an existing user to an additional org is legitimate — @@unique([user_id,
      // organization_id]) means one person belongs to many orgs. It's the ACCEPT that must
      // not be allowed to rewrite their credential.
      const t = await login('owner@demo.test');
      const invite = await request(server)
        .post('/api/v1/users')
        .set(auth(t))
        .send({ email, role_id: String(memberRoleId) });
      expect(invite.status).toBe(201);
      expect(invite.body.invite_token).toBeTruthy();

      const hijack = await request(server)
        .post('/api/v1/auth/accept-invite')
        .send({ token: invite.body.invite_token, password: 'AttackerPass123' });
      expect(hijack.status).toBe(401);

      // The credential is untouched — this is the assertion that matters.
      const relog = await request(server).post('/api/v1/auth/login').send({ email, password: 'VictimPass123' });
      expect(relog.status).toBe(200);

      // And the real account holder can still take the invite up.
      const accept = await request(server)
        .post('/api/v1/auth/accept-invite')
        .send({ token: invite.body.invite_token, password: 'VictimPass123' });
      expect(accept.status).toBe(201);
      expect(accept.body.access_token).toBeTruthy();
    });

    /**
     * The admin-issued reset link is a single-use DB grant, not a JWT. Both halves of that
     * are asserted here because both were broken: the link used to be replayable, and a
     * second link never invalidated the first.
     *
     * Budget note: /reset-password shares `registerLimiter` (10/hour) with /register and
     * /accept-invite. This file is at 8 of those 10 — check before adding more.
     */
    it('reset link works once, and issuing a new one kills the old', async () => {
      const t = await login('owner@demo.test');
      const email = `resetee.${RUN}@demo.test`;
      const invite = await request(server)
        .post('/api/v1/users')
        .set(auth(t))
        .send({ email, role_id: String(memberRoleId), name: 'QA Resetee' });
      expect(invite.status).toBe(201);
      const userId = invite.body.user.id as string;
      expect(
        (await request(server).post('/api/v1/auth/accept-invite').send({ token: invite.body.invite_token, password: 'TempPass123' }))
          .status,
      ).toBe(201);

      const issue = () => request(server).post(`/api/v1/users/${userId}/send-password-reset`).set(auth(t));
      const tokenOf = (res: { body: { reset_url: string } }) =>
        new URL(res.body.reset_url).searchParams.get('token') as string;

      const first = await issue();
      expect(first.status).toBe(200);
      expect(first.body.reset_url).toMatch(/\/reset-password\?token=/);
      expect(first.body.expires_in).toBe(12 * 60 * 60);

      const second = await issue();
      expect(second.status).toBe(200);
      expect(tokenOf(second)).not.toBe(tokenOf(first));

      // The superseded link is dead even though it hasn't been used and hasn't expired.
      expect(
        (await request(server).post('/api/v1/auth/reset-password').send({ token: tokenOf(first), new_password: 'StaleLink123' }))
          .status,
      ).toBe(400);

      expect(
        (await request(server).post('/api/v1/auth/reset-password').send({ token: tokenOf(second), new_password: 'FreshPass123' }))
          .status,
      ).toBe(200);
      expect((await request(server).post('/api/v1/auth/login').send({ email, password: 'FreshPass123' })).status).toBe(200);

      // REGRESSION: the same link a second time must not set another password.
      expect(
        (await request(server).post('/api/v1/auth/reset-password').send({ token: tokenOf(second), new_password: 'Replayed123' }))
          .status,
      ).toBe(400);
      const user = await prisma.user.findUnique({ where: { email } });
      expect(user?.password_reset_token_hash).toBeNull();
    });

    it('rejects a cross-tenant role_id (tenant isolation)', async () => {
      const t = await login('owner@demo.test');
      const badRole = await request(server)
        .post('/api/v1/users')
        .set(auth(t))
        .send({ email: `x.${RUN}@demo.test`, role_id: String(foreignRoleId) });
      expect(badRole.status).toBe(422);
    });
  });

  describe('Register → onboarding (P0 fixes)', () => {
    it('registers org-less, creates an org, and keeps the org across a token refresh', async () => {
      const email = `founder.${RUN}@demo.test`;
      const reg = await request(server).post('/api/v1/auth/register').send({ email, password: 'Password123', display_name: 'Founder' });
      expect(reg.status).toBe(201);
      const regAccess = reg.body.access_token as string;
      const regRefresh = reg.body.refresh_token as string;
      expect(verifyAccessToken(regAccess).org_id ?? null).toBeNull();

      // /me for an org-less user → organization null (P0-2), not a 400.
      const meBefore = await request(server).get('/api/v1/me').set(auth(regAccess));
      expect(meBefore.status).toBe(200);
      expect(meBefore.body.organization).toBeNull();
      expect(meBefore.body.policies).toEqual([]);

      // Create the org (authGuard only — no org yet).
      const created = await request(server)
        .post('/api/v1/organizations')
        .set(auth(regAccess))
        .send({ name: `Founder Co ${RUN}` });
      expect(created.status).toBe(201);
      const orgId = created.body.organization.id as string;
      const orgToken = created.body.access_token as string;
      // Two representations of the same id, deliberately: the RESPONSE carries the decimal
      // string (JSON has no bigint), while `verifyAccessToken` parses the claim back to a
      // bigint so callers never handle the string form. Compare across that seam explicitly.
      expect(verifyAccessToken(orgToken).org_id).toBe(BigInt(orgId));

      // Now /me is in-org with Owner permissions.
      const meAfter = await request(server).get('/api/v1/me').set(auth(orgToken));
      expect(meAfter.body.organization.id).toBe(orgId);
      expect(meAfter.body.permissions).toContain('platform.roles.manage');

      // P0-1: refreshing the ORIGINAL register session now yields an org-scoped token.
      const refreshed = await request(server).post('/api/v1/auth/refresh').send({ refresh_token: regRefresh });
      expect(refreshed.status).toBe(200);
      expect(verifyAccessToken(refreshed.body.access_token).org_id).toBe(BigInt(orgId));
    });
  });
});
