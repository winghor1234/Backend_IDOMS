import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@/generated/prisma/client';
import { seedPermissions, seedRoles } from '../shared/access';
import { seedComplaints } from './complaints';
import { seedDemoLogin } from './demo-login';

/**
 * Bring an existing dev database up to the complaints module without a reset: syncs the permission
 * catalog + system roles (`complaints.*`, the new "ເຈົ້າໜ້າທີ່ຮັບຄຳຮ້ອງ" role) and adds the demo
 * complaints and the complaint-desk login (complaint@demo.test) to the demo organization.
 * Run: `npx tsx scripts/seed/dev/run-complaints.ts`
 */
async function main() {
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
  try {
    await seedPermissions(prisma);
    await seedRoles(prisma);
    const org = await prisma.organization.findFirst({ where: { slug: 'demo' }, select: { id: true, slug: true } });
    if (!org) throw new Error('Demo organization not found — run the dev seed first');
    await seedDemoLogin(prisma, org.id, 'complaint@demo.test', 'ເຈົ້າໜ້າທີ່ຮັບຄຳຮ້ອງ');
    const user = async (email: string) => {
      const u = await prisma.user.findFirst({ where: { email }, select: { id: true } });
      if (!u) throw new Error(`${email} not found`);
      return u.id;
    };
    const made = await seedComplaints(prisma, org.id, { officer: await user('inspection@demo.test'), desk: await user('owner@demo.test') });
    console.log(`  ✓ ${org.slug}: ${made} demo complaints`);
  } finally {
    await prisma.$disconnect();
  }
}

void main().catch((err) => {
  console.error(err);
  process.exit(1);
});
