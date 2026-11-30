import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@/generated/prisma/client';

/**
 * One-off backfill for the introduction of `platform.users.barcode`.
 *
 * `prisma:seed:access` reconciles SYSTEM roles only (`organization_id = null`) — it resets their
 * grants from `SYSTEM_ROLES`, so Owner/Admin/Manager pick the new code up automatically. It does
 * not, and must not, touch a tenant's CUSTOM roles: those are the org's own configuration.
 *
 * Without this script, every custom role that today holds `platform.users.manage` would silently
 * lose the ability to issue or regenerate a staff badge the moment the guard ships — a capability
 * they already had (staff management). This grants the new code to exactly those roles,
 * preserving the status quo. Roles that were never given user-management access are left alone.
 *
 * Idempotent: safe to re-run, and a no-op once every such role holds it.
 *
 *   npm run prisma:seed:access && npm run prisma:seed:backfill:users-barcode
 */

const BASE_CODE = 'platform.users.manage';
const NEW_CODE = 'platform.users.barcode';

const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL });
const prisma = new PrismaClient({ adapter });

async function main(): Promise<void> {
  const [base, next] = await Promise.all([
    prisma.permission.findUnique({ where: { code: BASE_CODE }, select: { id: true } }),
    prisma.permission.findUnique({ where: { code: NEW_CODE }, select: { id: true } }),
  ]);

  if (!base) throw new Error(`'${BASE_CODE}' is not in the Permission table.`);
  if (!next) {
    throw new Error(`'${NEW_CODE}' is not in the Permission table — run 'npm run prisma:seed:access' first.`);
  }

  // Custom roles only. System roles carry `organization_id = null` and are owned by the seeder.
  const holders = await prisma.rolePermission.findMany({
    where: { permission_id: base.id, role: { organization_id: { not: null } } },
    select: { role_id: true },
  });
  const roleIds = [...new Set(holders.map((h) => h.role_id))];

  if (roleIds.length === 0) {
    console.log(`No custom role holds '${BASE_CODE}' — nothing to backfill.`);
    return;
  }

  const result = await prisma.rolePermission.createMany({
    data: roleIds.map((role_id) => ({ role_id, permission_id: next.id })),
    skipDuplicates: true,
  });

  console.log(`  ✓ ${roleIds.length} custom role(s) hold '${BASE_CODE}'`);
  console.log(`  ✓ granted '${NEW_CODE}' to ${result.count} of them (the rest already had it)`);
}

main()
  .catch((err) => {
    console.error('Backfill failed:', err);
    process.exit(1);
  })
  .finally(() => void prisma.$disconnect());
