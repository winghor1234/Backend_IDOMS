import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@/generated/prisma/client';
import { seedPermissions, seedRoles } from '../shared/access';
import { seedDepartment } from './inspection';

/**
 * Prod seed: permission catalog, system roles, and the department with its first
 * administrator and obligation types (all from `.env.prod` — see `./inspection`).
 * No demo data. Idempotent — safe to run repeatedly.
 */
const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL });
const prisma = new PrismaClient({ adapter });

async function main(): Promise<void> {
  console.log('Seeding (prod)…');
  await seedPermissions(prisma);
  const roleIdBySlug = await seedRoles(prisma);
  await seedDepartment(prisma, roleIdBySlug);
  console.log('Seed complete.');
}

main()
  .catch((err) => {
    console.error('Seed failed:', err);
    process.exit(1);
  })
  .finally(() => void prisma.$disconnect());
