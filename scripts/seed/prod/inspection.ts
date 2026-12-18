import type { PrismaClient } from '@/generated/prisma/client';
import { hashPassword } from '@/common/utils/password';
import { seedGeoAreas } from '../shared/geo-areas';
import { seedObligationTypes } from '../shared/obligation-types';
import { seedMessaging } from '../shared/messaging';
import { seedAuditCriteria } from '../shared/audit-criteria';

interface DepartmentEnv {
  orgName: string;
  orgSlug: string;
  adminEmail: string;
  adminName: string;
  adminPassword: string;
}

/** Read from `.env.prod`. Missing or weak values stop the seed — never a default password. */
function readEnv(): DepartmentEnv {
  const need = (key: string): string => {
    const v = process.env[key]?.trim();
    if (!v) throw new Error(`${key} is required in the production environment`);
    return v;
  };
  const adminPassword = need('SEED_ADMIN_PASSWORD');
  if (adminPassword.length < 12) throw new Error('SEED_ADMIN_PASSWORD must be at least 12 characters');
  return {
    orgName: need('SEED_ORG_NAME'),
    orgSlug: process.env.SEED_ORG_SLUG?.trim() || 'inspection',
    adminEmail: need('SEED_ADMIN_EMAIL').toLowerCase(),
    adminName: process.env.SEED_ADMIN_NAME?.trim() || 'Administrator',
    adminPassword,
  };
}

/**
 * The department (one organization), its first administrator (organization owner + platform
 * owner) and the obligation types. Idempotent; the password is set only when the account is
 * first created, so a password changed after login is never reset by a re-run.
 */
export async function seedDepartment(prisma: PrismaClient, roleIdBySlug: Map<string, bigint>): Promise<void> {
  const env = readEnv();
  const ownerRoleId = roleIdBySlug.get('role_owner');
  if (!ownerRoleId) throw new Error('System role role_owner is missing — seedRoles must run first');

  const org = await prisma.organization.upsert({
    where: { slug: env.orgSlug },
    update: { name: env.orgName },
    create: {
      name: env.orgName,
      slug: env.orgSlug,
      locale: 'lo-LA',
      timezone: 'Asia/Vientiane',
      currency_code: 'LAK',
    },
  });

  const admin = await prisma.user.upsert({
    where: { email: env.adminEmail },
    update: { name: env.adminName, status: 'ACTIVE', is_platform_staff: true, platform_staff_role: 'owner' },
    create: {
      email: env.adminEmail,
      name: env.adminName,
      password_hash: await hashPassword(env.adminPassword),
      status: 'ACTIVE',
      is_platform_staff: true,
      platform_staff_role: 'owner',
    },
  });

  await prisma.organizationMember.upsert({
    where: { user_id_organization_id: { user_id: admin.id, organization_id: org.id } },
    update: { role_id: ownerRoleId, is_owner: true },
    create: { user_id: admin.id, organization_id: org.id, role_id: ownerRoleId, is_owner: true, accepted_at: new Date() },
  });

  const types = await seedObligationTypes(prisma, org.id);
  const areas = await seedGeoAreas(prisma, org.id);
  await seedMessaging(prisma, org.id);
  await seedAuditCriteria(prisma, org.id);
  console.log(`  ✓ department "${env.orgName}", admin ${env.adminEmail}, ${types.size} obligation types, ${areas} new geo areas`);
}
