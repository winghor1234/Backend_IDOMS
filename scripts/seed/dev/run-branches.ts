import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@/generated/prisma/client';
import { seedPermissions, seedRoles } from '../shared/access';
import { seedBranches } from './branches';

/**
 * Bring an existing dev database up to the branches module without a reset: syncs the
 * permission catalog + system-role grants (adds `branches.manage` to Admin/Owner) and adds the
 * demo branches to the demo organization.
 * Run: `npx tsx scripts/seed/dev/run-branches.ts`
 */
async function main() {
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
  try {
    await seedPermissions(prisma);
    await seedRoles(prisma);
    const org = await prisma.organization.findFirst({ where: { slug: 'demo' }, select: { id: true, slug: true } });
    if (!org) throw new Error('Demo organization not found — run the dev seed first');
    const r = await seedBranches(prisma, org.id);
    console.log(`  ✓ ${org.slug}: ${r.branches} branches, ${r.linked} companies / staff linked`);
  } finally {
    await prisma.$disconnect();
  }
}

void main().catch((err) => {
  console.error(err);
  process.exit(1);
});
