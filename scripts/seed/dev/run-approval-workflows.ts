import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@/generated/prisma/client';
import { seedPermissions, seedRoles } from '../shared/access';

/**
 * Bring an existing database up to the approval-workflow module without a reset: syncs the
 * permission catalog + system-role grants (adds `approvals.workflow.manage` to Admin/Owner).
 * No workflow is seeded — requests keep the built-in chain until an administrator publishes one.
 * Run: `npx tsx scripts/seed/dev/run-approval-workflows.ts`
 */
async function main() {
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
  try {
    await seedPermissions(prisma);
    await seedRoles(prisma);
    console.log('  ✓ permissions synced');
  } finally {
    await prisma.$disconnect();
  }
}

void main().catch((err) => {
  console.error(err);
  process.exit(1);
});
