import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@/generated/prisma/client';
import { seedPermissions } from './permissions';
import { seedRoles, roleKey } from './roles';
import { idFor, resolveByNaturalKey } from './registry';
import { seedUsers, DEMO_USERS, SEED_LOGINS, seedLogin } from './users';
import { seedOrganizations, type SeededOrg } from './organizations';
import { seedPlatform } from './platform';
import { seedExtras } from './extras';
import { seedSatellites } from './satellites';
import { seedInspection } from './inspection';
import { seedObligations } from './obligations';
import { linkPlaceIds, seedGeoAreas } from '../shared/geo-areas';
import { seedBranches } from './branches';
import { logImageSummary, resetImageStats } from './images';

/**
 * Dev seed — twenty Lao sample organizations (flagship "Dok Champa" + 19 satellites), ~20
 * staff, with real images uploaded to storage. Every seeded model
 * reaches ≥20 rows (verify with `scripts/seed/dev/verify-counts.ts`). Idempotent — every row
 * reconciles on a natural key; primary keys are `autoincrement()` and generated ids flow via
 * ./registry.ts, so the module order below is load-bearing.
 */
const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL });
const prisma = new PrismaClient({ adapter });

/** Deterministic `OrganizationMember.staff_id` (the employee-number "source id"). */
function memberStaffId(index: number): string {
  return `EMP${String(index + 1).padStart(3, '0')}`;
}
/** Deterministic staff-badge `OrganizationMember.barcode`, reusing `staff_id` as source id. */
function staffBarcode(staffId: string): string {
  return `STF-${staffId}`;
}

/** Every flagship user joins `demo` with their matching system role. */
async function seedMembers(demoOrg: SeededOrg, idByEmail: Map<string, bigint>): Promise<void> {
  for (const [i, u] of SEED_LOGINS.entries()) {
    const userId = idByEmail.get(seedLogin(u));
    if (userId === undefined) continue;
    const roleId = idFor(roleKey(u.roleSlug));
    const staffId = memberStaffId(i);
    await prisma.organizationMember.upsert({
      where: { user_id_organization_id: { user_id: userId, organization_id: demoOrg.orgId } },
      update: { role_id: roleId, is_owner: u.roleSlug === 'role_owner', accepted_at: new Date('2026-01-10T00:00:00Z'), staff_id: staffId, barcode: staffBarcode(staffId) },
      create: { user_id: userId, organization_id: demoOrg.orgId, role_id: roleId, is_owner: u.roleSlug === 'role_owner', accepted_at: new Date('2026-01-10T00:00:00Z'), staff_id: staffId, barcode: staffBarcode(staffId) },
    });
  }
  console.log(`  ✓ ${SEED_LOGINS.length} flagship members`);
}

/** One ABAC policy per org — a role-scoped ALLOW. */
async function seedPolicies(orgIds: Map<string, SeededOrg>): Promise<void> {
  let n = 0;
  for (const [slug, org] of orgIds) {
    const policies: { effect: 'ALLOW' | 'DENY'; action: string; subject: string; role: string | null; conditions?: Record<string, boolean>; desc: string }[] = [
      { effect: 'ALLOW', action: 'manage', subject: 'Role', role: 'role_admin', desc: 'Admins may manage roles.' },
    ];
    for (const p of policies) {
      const roleId = p.role === null ? null : idFor(roleKey(p.role));
      const data = { organization_id: org.orgId, role_id: roleId, effect: p.effect, action: p.action, subject: p.subject, conditions: p.conditions ?? undefined, description: p.desc };
      await resolveByNaturalKey(`policy_${slug}_${p.action}_${p.subject}`, {
        find: () => prisma.policy.findFirst({ where: { organization_id: org.orgId, effect: p.effect, action: p.action, subject: p.subject } }),
        update: (id) => prisma.policy.update({ where: { id }, data }),
        create: () => prisma.policy.create({ data }),
      });
      n += 1;
    }
  }
  console.log(`  ✓ ${n} policies (across ${orgIds.size} orgs)`);
}

/** One active session per flagship user, scoped to the demo org. */
async function seedSessions(demoOrgId: bigint, idByEmail: Map<string, bigint>): Promise<void> {
  const expiresAt = new Date('2026-12-31T00:00:00Z');
  for (const u of SEED_LOGINS) {
    const userId = idByEmail.get(seedLogin(u));
    if (userId === undefined) continue;
    const refreshTokenHash = `seed-placeholder-${u.key}`;
    await resolveByNaturalKey(`session_${u.key}`, {
      find: () => prisma.session.findFirst({ where: { user_id: userId, refresh_token_hash: refreshTokenHash } }),
      update: (id) => prisma.session.update({ where: { id }, data: { expires_at: expiresAt, organization_id: demoOrgId } }),
      create: () => prisma.session.create({ data: { user_id: userId, organization_id: demoOrgId, refresh_token_hash: refreshTokenHash, expires_at: expiresAt, device_info: 'Seed script', ip_address: '127.0.0.1' } }),
    });
  }
  console.log(`  ✓ ${SEED_LOGINS.length} flagship sessions`);
}

async function main(): Promise<void> {
  console.log('Seeding (dev) — Lao sample organizations…');
  resetImageStats();
  await seedPermissions(prisma);
  await seedRoles(prisma);
  const idByEmail = await seedUsers(prisma);

  const ownerId = idByEmail.get('owner@demo.test');
  if (ownerId === undefined) throw new Error('demo owner user was not seeded');

  const orgIds = await seedOrganizations(prisma, ownerId);
  const demoOrg = orgIds.get('demo');
  if (!demoOrg) throw new Error('demo organization was not seeded');
  const userIds = DEMO_USERS.map((u) => idByEmail.get(seedLogin(u))).filter((v): v is bigint => v !== undefined);

  await seedMembers(demoOrg, idByEmail);
  await seedPolicies(orgIds);
  await seedSessions(demoOrg.orgId, idByEmail);
  await seedPlatform(prisma, demoOrg.orgId, ownerId, orgIds, userIds);
  await seedExtras(prisma, userIds);
  await seedSatellites(prisma, orgIds, idByEmail);
  {
    const need = (email: string): bigint => {
      const id = idByEmail.get(email);
      if (id === undefined) throw new Error(`${email} was not seeded`);
      return id;
    };
    const actors = {
      tracking: need('tracking@demo.test'),
      reviewer: need('inspection@demo.test'),
      approver: need('inspection2@demo.test'),
      finance: need('finance@demo.test'),
    };
    await seedInspection(prisma, demoOrg.orgId, actors);
    await seedObligations(prisma, demoOrg.orgId, actors);
    console.log(`  ✓ ${await seedGeoAreas(prisma, demoOrg.orgId)} geo areas, ${await linkPlaceIds(prisma, demoOrg.orgId)} places linked`);
    const branches = await seedBranches(prisma, demoOrg.orgId);
    console.log(`  ✓ ${branches.branches} branches, ${branches.linked} companies / staff linked`);
  }


  logImageSummary();
  console.log(
    `Seed complete. Demo logins (password: Password123): ${DEMO_USERS.slice(0, 4).map((u) => `${u.email} / ${u.username}`).join(', ')}, and nomail.demo (no email)`,
  );
}

main()
  .catch((err) => {
    console.error('Seed failed:', err);
    process.exit(1);
  })
  .finally(() => void prisma.$disconnect());
