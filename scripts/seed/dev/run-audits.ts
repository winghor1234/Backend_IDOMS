import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@/generated/prisma/client';
import { seedPermissions, seedRoles } from '../shared/access';
import { seedAudits } from './audits';

/**
 * Bring an existing dev database up to the audits module without a reset: syncs the permission
 * catalog + system-role grants (`audits.*`, file upload for inspection / head), adds the starter
 * criteria and a few demo audits to the demo organization.
 * Run: `npx tsx scripts/seed/dev/run-audits.ts`
 */
async function main() {
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
  try {
    await seedPermissions(prisma);
    await seedRoles(prisma);
    const org = await prisma.organization.findFirst({ where: { slug: 'demo' }, select: { id: true, slug: true } });
    if (!org) throw new Error('Demo organization not found — run the dev seed first');
    const user = async (email: string) => {
      const u = await prisma.user.findFirst({ where: { email }, select: { id: true } });
      if (!u) throw new Error(`${email} not found`);
      return u.id;
    };
    const made = await seedAudits(prisma, org.id, { reviewer: await user('inspection@demo.test'), approver: await user('inspection2@demo.test') });
    console.log(`  ✓ ${org.slug}: ${made} demo audits`);
  } finally {
    await prisma.$disconnect();
  }
}

void main().catch((err) => {
  console.error(err);
  process.exit(1);
});
