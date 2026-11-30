import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@/generated/prisma/client';
import { hashPassword } from '@/common/utils/password';
import { seedPermissions, seedRoles } from '../shared/access';

/**
 * Prod seed: permission catalog, system roles, and the initial platform-staff
 * accounts — the platform config every environment needs. Deliberately does NOT
 * create demo organizations; org accounts are created through normal signup.
 * Idempotent — safe to run repeatedly.
 */
const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL });
const prisma = new PrismaClient({ adapter });

/**
 * Bootstrap platform-staff accounts (`is_platform_staff: true`) — the two founder logins
 * needed to access the platform admin console before anyone else can be invited through it.
 * `SEED_STAFF_PASSWORD` overrides the shared bootstrap password without editing this file;
 * rotate each account's password after first login. Idempotent — upserts on `email`.
 */
const PLATFORM_STAFF = [
  { email: 'sonephetmnlv@gmail.com', name: 'Sonephet', platform_staff_role: 'owner' },
  { email: 'thavisoukmnlv@gmail.com', name: 'Thavisouk', platform_staff_role: 'owner' },
] as const;

async function seedPlatformStaff(): Promise<void> {
  const password = process.env.SEED_STAFF_PASSWORD ?? 'Password123';
  const password_hash = await hashPassword(password);
  for (const s of PLATFORM_STAFF) {
    await prisma.user.upsert({
      where: { email: s.email },
      update: { name: s.name, is_platform_staff: true, platform_staff_role: s.platform_staff_role, status: 'ACTIVE' },
      create: {
        email: s.email,
        name: s.name,
        password_hash,
        status: 'ACTIVE',
        is_platform_staff: true,
        platform_staff_role: s.platform_staff_role,
      },
    });
  }
  console.log(`  ✓ ${PLATFORM_STAFF.length} platform-staff accounts`);
}

async function main(): Promise<void> {
  console.log('Seeding (prod)…');
  await seedPermissions(prisma);
  await seedRoles(prisma);
  await seedPlatformStaff();
  console.log('Seed complete.');
}

main()
  .catch((err) => {
    console.error('Seed failed:', err);
    process.exit(1);
  })
  .finally(() => void prisma.$disconnect());
