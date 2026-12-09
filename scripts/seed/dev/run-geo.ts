import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@/generated/prisma/client';
import { seedPermissions, seedRoles } from '../shared/access';
import { linkPlaceIds, seedGeoAreas } from '../shared/geo-areas';

/**
 * Bring an existing dev database up to the geography module without a reset: syncs the
 * permission catalog + system-role grants (adds `geo.manage` to Admin/Owner) and adds the
 * missing provinces / districts / villages to every organization.
 * Run: `npx tsx scripts/seed/dev/run-geo.ts`
 */
async function main() {
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
  try {
    await seedPermissions(prisma);
    await seedRoles(prisma);
    const orgs = await prisma.organization.findMany({ select: { id: true, slug: true } });
    for (const org of orgs) {
      const added = await seedGeoAreas(prisma, org.id);
      console.log(`  ✓ ${org.slug}: ${added} new geo areas, ${await linkPlaceIds(prisma, org.id)} places linked`);
    }
  } finally {
    await prisma.$disconnect();
  }
}

void main().catch((err) => {
  console.error(err);
  process.exit(1);
});
