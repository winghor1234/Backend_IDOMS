import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@/generated/prisma/client';
import { seedPermissions, seedRoles } from '../shared/access';
import { hashPassword } from '@/common/utils/password';
import { seedComplaints } from './complaints';
import { DEMO_PASSWORD, SEED_LOGINS } from './users';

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
    await seedDeskLogin(prisma, org.id);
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

/** complaint@demo.test with the "ເຈົ້າໜ້າທີ່ຮັບຄຳຮ້ອງ" role; the password is set only on create. */
async function seedDeskLogin(prisma: PrismaClient, organizationId: bigint) {
  const index = SEED_LOGINS.findIndex((u) => u.email === 'complaint@demo.test');
  const login = SEED_LOGINS[index];
  if (!login?.email) throw new Error('complaint@demo.test is missing from SEED_LOGINS');
  const role = await prisma.role.findFirst({ where: { organization_id: null, is_system: true, name: 'ເຈົ້າໜ້າທີ່ຮັບຄຳຮ້ອງ', deleted_at: null }, select: { id: true } });
  if (!role) throw new Error('role ເຈົ້າໜ້າທີ່ຮັບຄຳຮ້ອງ not found');
  const user = await prisma.user.upsert({
    where: { email: login.email },
    update: { name: login.name },
    create: { email: login.email, username: login.username, name: login.name, password_hash: await hashPassword(DEMO_PASSWORD), status: 'ACTIVE' },
  });
  const staffId = `EMP${String(index + 1).padStart(3, '0')}`;
  await prisma.organizationMember.upsert({
    where: { user_id_organization_id: { user_id: user.id, organization_id: organizationId } },
    update: { role_id: role.id },
    create: { user_id: user.id, organization_id: organizationId, role_id: role.id, accepted_at: new Date(), staff_id: staffId, barcode: `STF-${staffId}` },
  });
  console.log(`  ✓ ${login.email} (password ${DEMO_PASSWORD})`);
}

void main().catch((err) => {
  console.error(err);
  process.exit(1);
});
