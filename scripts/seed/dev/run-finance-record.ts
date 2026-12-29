import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@/generated/prisma/client';
import { seedPermissions, seedRoles } from '../shared/access';
import { seedDemoLogin } from './demo-login';

/**
 * Bring an existing dev database to "finance records, another finance officer verifies"
 * (user 2026-12-28) without a reset: syncs the system-role grants (`payments.record` moves from
 * ຝ່າຍຕິດຕາມພັນທະ to ຝ່າຍການເງິນ, which also gets file upload for the slip) and adds the second
 * finance login finance2@demo.test. Run: `npx tsx scripts/seed/dev/run-finance-record.ts`
 */
async function main() {
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
  try {
    await seedPermissions(prisma);
    await seedRoles(prisma);
    const org = await prisma.organization.findFirst({ where: { slug: 'demo' }, select: { id: true } });
    if (!org) throw new Error('Demo organization not found — run the dev seed first');
    await seedDemoLogin(prisma, org.id, 'finance2@demo.test', 'ຝ່າຍການເງິນ');
  } finally {
    await prisma.$disconnect();
  }
}

void main().catch((err) => {
  console.error(err);
  process.exit(1);
});
