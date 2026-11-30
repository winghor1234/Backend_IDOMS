import request from 'supertest';
import type { Express } from 'express';
import { createApp } from '@/app';
import { prisma, disconnectPrisma } from '@/infra/prisma';
import { closeServer, listenOnLoopback, type Server } from './support/http-server';

/**
 * Route integration test against a REAL test database. Requires:
 *   docker compose up -d postgres  &&  prisma migrate deploy  &&  prisma db seed
 * CI sets RUN_INTEGRATION=1 after provisioning services; locally it's skipped so
 * `npm test` (unit) passes without infra. Exercises auth → RBAC → users end-to-end.
 */
const describeIntegration = process.env.RUN_INTEGRATION ? describe : describe.skip;

describeIntegration('Users API (integration)', () => {
  let app: Express;
  let server: Server;
  let memberRoleId: bigint;

  beforeAll(async () => {
    app = createApp();
    server = await listenOnLoopback(app);
    // Resolved, not hardcoded: ids are BigInt autoincrement and depend on seed order.
    const role = await prisma.role.findFirst({ where: { name: 'Member', is_system: true } });
    if (!role) throw new Error('system role "Member" is not seeded — run the dev seed');
    memberRoleId = role.id;
  });

  afterAll(async () => {
    await closeServer(server);
    await disconnectPrisma();
  });

  /**
   * Memoised per email, deliberately. `registerLimiter` rate-limits the login route, so a suite
   * that logs in once per test starts answering 429 as soon as it grows past a handful of cases —
   * a failure that looks like a broken endpoint and is really just the limiter doing its job.
   * One token per identity is also what a real client does.
   */
  const tokens = new Map<string, string>();
  async function login(email: string): Promise<string> {
    const cached = tokens.get(email);
    if (cached) return cached;
    const res = await request(server).post('/api/v1/auth/login').send({ email, password: 'Password123' });
    expect(res.status).toBe(200);
    const token = res.body.access_token as string;
    tokens.set(email, token);
    return token;
  }

  it('rejects unauthenticated access with 401', async () => {
    const res = await request(server).get('/api/v1/users');
    expect(res.status).toBe(401);
    expect(res.body).toHaveProperty('detail');
  });

  it('lists members for an owner (has platform.users.read)', async () => {
    const token = await login('owner@demo.test');
    const res = await request(server).get('/api/v1/users').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.items)).toBe(true);
    expect(res.body).toMatchObject({ limit: expect.any(Number), offset: expect.any(Number), total: expect.any(Number) });
    expect(res.body.total).toBeGreaterThanOrEqual(2);
  });

  it('forbids a read-only member from inviting (403, lacks platform.users.invite)', async () => {
    const token = await login('member@demo.test');
    const res = await request(server)
      .post('/api/v1/users')
      .set('Authorization', `Bearer ${token}`)
      // A fully VALID payload, so the 403 below can only come from the permission gate.
      .send({ email: 'new.hire@demo.test', role_id: String(memberRoleId) });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('forbidden');
  });

  it('forbids a read-only member from previewing an import (403)', async () => {
    // The dry run carries the same guard as the write it predicts — a preview that leaked
    // "is this email already a member" to someone who cannot invite would be a read the
    // permission model never granted.
    const token = await login('member@demo.test');
    const res = await request(server)
      .post('/api/v1/users/import/preview')
      .set('Authorization', `Bearer ${token}`)
      .send({ rows: [{ email: 'new.hire@demo.test', role: 'Member' }] });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('forbidden');
  });

  it('routes /import ahead of /:id rather than parsing it as a user id', async () => {
    // The literal must win. If `/import` were ever captured by a param route, this would come
    // back 422 from `zId()` (or 404) instead of the envelope — a silent break at the URL layer.
    const token = await login('owner@demo.test');
    const res = await request(server)
      .post('/api/v1/users/import/preview')
      .set('Authorization', `Bearer ${token}`)
      .send({ rows: [{ email: 'new.hire@demo.test', role: 'Member' }] });

    expect(res.status).toBe(200);
    // These two routes are the only ones under /users that carry the modules envelope.
    expect(res.body).toMatchObject({ success: true, data: { summary: expect.any(Object) } });
    expect(res.body.data.summary.total).toBe(1);
    // Create-only: an import can never report an update.
    expect(res.body.data.summary.update_count).toBe(0);
  });

  /**
   * The import's behaviour against a REAL database — the half the unit suites cannot reach,
   * because they stub every lookup. What is actually under test here is that
   * `roleNameIndex` / `memberEmailIndex` resolve the same names the rest of
   * the app resolves, and that the create-only and trashed-member rules hold end to end.
   */
  describe('bulk import behaviour', () => {
    /** Unique per run so a re-run never collides with the member a previous run created. */
    let freshEmail: string;
    /**
     * The owner's org, looked up by slug rather than hardcoded: org ids are autoincrement, and a
     * database that has been seeded more than once puts the demo org somewhere other than 1.
     */
    let demoOrgId: bigint;

    const preview = async (token: string, rows: unknown[]) =>
      request(server)
        .post('/api/v1/users/import/preview')
        .set('Authorization', `Bearer ${token}`)
        .send({ rows });

    beforeAll(async () => {
      const org = await prisma.organization.findUnique({ where: { slug: 'demo' }, select: { id: true } });
      if (!org) throw new Error('demo org is not seeded — run the dev seed');
      demoOrgId = org.id;
      freshEmail = `import.probe.${Date.now()}@demo.test`;
    });

    it('resolves real role names, and rejects each bad cell by its own code', async () => {
      const token = await login('owner@demo.test');
      const res = await preview(token, [
        { email: freshEmail, name: 'Probe One', role: 'Member' },
        { email: 'bad.role@demo.test', role: 'Not A Role' },
        { email: freshEmail, role: 'Member' },
        { email: 'owner@demo.test', role: 'Member' },
      ]);

      expect(res.status).toBe(200);
      const codes = res.body.data.rows.map((r: { code?: string }) => r.code);
      expect(codes).toEqual([
        undefined, // the good row — CREATE carries no code
        'roleNotFound',
        'duplicateInFile',
        'alreadyMember',
      ]);
      expect(res.body.data.rows[0].status).toBe('CREATE');
      // Create-only holds even when a row matches an existing member.
      expect(res.body.data.summary.update_count).toBe(0);
      expect(res.body.data.summary).toMatchObject({ total: 4, create_count: 1, error_count: 3 });
    });

    it('commits a member as PENDING and mails nobody when send_invites is false', async () => {
      const token = await login('owner@demo.test');
      const res = await request(server)
        .post('/api/v1/users/import')
        .set('Authorization', `Bearer ${token}`)
        .send({
          rows: [{ email: freshEmail, name: 'Probe One', role: 'Member' }],
          send_invites: false,
        });

      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({ created_count: 1, failed_count: 0, updated_count: 0 });

      // Pending == the invite was never accepted. The membership exists
      // regardless of delivery, which is the whole point of the send_invites flag.
      const member = await prisma.organizationMember.findFirst({
        where: { organization_id: demoOrgId, user: { email: freshEmail } },
        select: { id: true, accepted_at: true },
      });
      expect(member?.accepted_at).toBeNull();
      // No password until the invitee sets one.
      const user = await prisma.user.findUnique({
        where: { email: freshEmail },
        select: { password_hash: true },
      });
      expect(user?.password_hash).toBeNull();
    });

    it('rejects the same file on a second run instead of updating anyone', async () => {
      const token = await login('owner@demo.test');
      const res = await preview(token, [{ email: freshEmail, role: 'Member' }]);
      expect(res.body.data.rows[0].code).toBe('alreadyMember');
      expect(res.body.data.summary.update_count).toBe(0);
    });

    /**
     * The regression that matters most. `@@unique([user_id, organization_id])` is not partial on
     * `deleted_at`, so a soft-deleted membership still owns the pair — re-inviting a removed member
     * sails past `invite()`'s ConflictError and dies on a raw P2002. Before this rule existed that
     * was a 500; it must be a named, actionable rejection.
     */
    it('reports a REMOVED member as memberTrashed, not a 500', async () => {
      const token = await login('owner@demo.test');
      const target = await prisma.user.findUnique({ where: { email: freshEmail }, select: { id: true } });
      await request(server)
        .delete(`/api/v1/users/${target?.id}`)
        .set('Authorization', `Bearer ${token}`)
        .expect(204);

      const res = await preview(token, [{ email: freshEmail, role: 'Member' }]);
      expect(res.status).toBe(200);
      expect(res.body.data.rows[0].code).toBe('memberTrashed');

      // And the commit path agrees rather than throwing — same code, never an unhandled P2002.
      const commit = await request(server)
        .post('/api/v1/users/import')
        .set('Authorization', `Bearer ${token}`)
        .send({ rows: [{ email: freshEmail, role: 'Member' }] });
      expect(commit.status).toBe(200);
      expect(commit.body.data.failed_count).toBe(1);
      expect(commit.body.data.items[0].code).toBe('memberTrashed');
    });
  });

  it('returns /me bootstrap for the owner', async () => {
    const token = await login('owner@demo.test');
    const res = await request(server).get('/api/v1/me').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.user.email).toBe('owner@demo.test');
    expect(res.body.permissions).toContain('platform.users.read');
    // No plans exist in this starter, so nothing is gated: /me still returns the entitlements SHAPE,
    // resolved to the empty grant — no gated modules or features and no numeric limits.
    expect(res.body.entitlements).toMatchObject({ modules: [], features: [], limits: {} });
  });
});
