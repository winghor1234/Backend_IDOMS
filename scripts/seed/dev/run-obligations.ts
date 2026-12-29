import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@/generated/prisma/client';
import { seedObligations } from './obligations';

/** Re-seed only the obligation samples on the demo org (no users/sessions reset). */
async function main() {
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
  try {
    const org = await prisma.organization.findFirstOrThrow({ where: { slug: 'demo' }, select: { id: true } });
    const id = async (email: string) => (await prisma.user.findFirstOrThrow({ where: { email }, select: { id: true } })).id;
    await seedObligations(prisma, org.id, {
      tracking: await id('tracking@demo.test'),
      reviewer: await id('inspection@demo.test'),
      approver: await id('inspection2@demo.test'),
      cashier: await id('finance2@demo.test'),
      finance: await id('finance@demo.test'),
    });
  } finally {
    await prisma.$disconnect();
  }
}

void main().catch((err) => {
  console.error(err);
  process.exit(1);
});
