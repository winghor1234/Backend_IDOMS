import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@/generated/prisma/client';
import { seedPermissions, seedRoles } from './shared/access';

/**
 * Standalone access-only seed: just the permission catalog + system-role grants, against
 * whatever `DATABASE_URL` points at. For reconciling roles after a `src/config/permissions.ts`
 * edit without the side effects of the full dev/uat/prod seeds (dev rebuilds 20 demo orgs;
 * prod also bootstraps platform-staff accounts). Idempotent.
 */
const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL });
const prisma = new PrismaClient({ adapter });

async function main(): Promise<void> {
  console.log('Seeding permissions + roles…');
  await seedPermissions(prisma);
  await seedRoles(prisma);
  console.log('Seed complete.');
}

main()
  .catch((err) => {
    console.error('Seed failed:', err);
    process.exit(1);
  })
  .finally(() => void prisma.$disconnect());
