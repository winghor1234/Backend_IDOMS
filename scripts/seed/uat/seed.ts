import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@/generated/prisma/client';
import { hashPassword } from '@/common/utils/password';
import { seedPermissions, seedRoles } from '../shared/access';

/**
 * UAT seed: shared permission catalog + system roles (same source of truth as
 * dev/prod), plus a single QA organization with 4 test users — one per system
 * role — for acceptance testing. Idempotent — safe to run repeatedly.
 *
 * Every primary key is `BigInt @id @default(autoincrement())`, so nothing here passes
 * an `id`: rows are reconciled on a natural key and the generated ids are carried in
 * local variables/maps. This file is standalone (it does not share the dev seed's
 * registry) because it only needs to resolve role slugs within one function.
 */
const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL });
const prisma = new PrismaClient({ adapter });

const UAT_PASSWORD = 'UatPassword123!';

const UAT_USERS = [
  { key: 'user_uat_owner', email: 'owner@uat.test', name: 'UAT Owner', roleSlug: 'role_owner' },
  { key: 'user_uat_admin', email: 'admin@uat.test', name: 'UAT Admin', roleSlug: 'role_admin' },
  { key: 'user_uat_manager', email: 'manager@uat.test', name: 'UAT Manager', roleSlug: 'role_manager' },
  { key: 'user_uat_member', email: 'member@uat.test', name: 'UAT Member', roleSlug: 'role_member' },
] as const;

async function seedQaOrg(roleIdBySlug: Map<string, bigint>): Promise<void> {
  const password = await hashPassword(UAT_PASSWORD);

  const org = await prisma.organization.upsert({
    where: { slug: 'uat-qa' },
    update: {},
    create: { name: 'UAT QA Org', slug: 'uat-qa', currency_code: 'USD', locale: 'en-US' },
  });


  let ownerUserId: bigint | undefined;

  for (const u of UAT_USERS) {
    const roleId = roleIdBySlug.get(u.roleSlug);
    if (roleId === undefined) throw new Error(`system role "${u.roleSlug}" was not seeded`);

    const user = await prisma.user.upsert({
      where: { email: u.email },
      update: { name: u.name },
      create: { email: u.email, name: u.name, password_hash: password, status: 'ACTIVE' },
    });
    if (u.roleSlug === 'role_owner') ownerUserId = user.id;

    await prisma.organizationMember.upsert({
      where: { user_id_organization_id: { user_id: user.id, organization_id: org.id } },
      update: { role_id: roleId, is_owner: u.roleSlug === 'role_owner', accepted_at: new Date() },
      create: {
        user_id: user.id,
        organization_id: org.id,
        role_id: roleId,
        is_owner: u.roleSlug === 'role_owner',
        accepted_at: new Date(),
      },
    });

    // Session has no unique constraint; the per-user placeholder token hash is the
    // natural key that keeps re-runs from stacking up sessions.
    const refreshTokenHash = `seed-placeholder-${u.key}`;
    const existingSession = await prisma.session.findFirst({
      where: { user_id: user.id, refresh_token_hash: refreshTokenHash },
    });
    const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
    if (existingSession) {
      await prisma.session.update({ where: { id: existingSession.id }, data: { expires_at: expiresAt } });
    } else {
      await prisma.session.create({
        data: {
          user_id: user.id,
          organization_id: org.id,
          refresh_token_hash: refreshTokenHash,
          expires_at: expiresAt,
          device_info: 'Seed script',
        },
      });
    }
  }

  // File has no unique constraint; the storage `key` identifies the object.
  const logoKey = 'orgs/uat-qa/logo.png';
  const existingFile = await prisma.file.findFirst({ where: { organization_id: org.id, key: logoKey } });
  if (!existingFile) {
    await prisma.file.create({
      data: {
        organization_id: org.id,
        bucket: 'uat-bucket',
        key: logoKey,
        filename: 'logo.png',
        content_type: 'image/png',
        size_bytes: 2048,
        uploaded_by_id: ownerUserId ?? null,
      },
    });
  } else {
    await prisma.file.update({ where: { id: existingFile.id }, data: { uploaded_by_id: ownerUserId ?? null } });
  }

  console.log(`  ✓ UAT QA org, ${UAT_USERS.length} users/members/sessions, 1 file`);
}

async function main(): Promise<void> {
  console.log('Seeding (uat)…');
  await seedPermissions(prisma);
  const roleIdBySlug = await seedRoles(prisma);
  await seedQaOrg(roleIdBySlug);
  console.log(`Seed complete. UAT logins (password: ${UAT_PASSWORD}): ${UAT_USERS.map((u) => u.email).join(', ')}`);
}

main()
  .catch((err) => {
    console.error('Seed failed:', err);
    process.exit(1);
  })
  .finally(() => void prisma.$disconnect());
