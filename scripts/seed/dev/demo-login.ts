import type { PrismaClient } from '@/generated/prisma/client';
import { hashPassword } from '@/common/utils/password';
import { DEMO_PASSWORD, SEED_LOGINS } from './users';

/**
 * Add one department login of `SEED_LOGINS` to an existing demo organization with the system role
 * `roleName` (the password is set only on create). The staff id follows its index, as the full seed.
 */
export async function seedDemoLogin(prisma: PrismaClient, organizationId: bigint, email: string, roleName: string) {
  const index = SEED_LOGINS.findIndex((u) => u.email === email);
  const login = SEED_LOGINS[index];
  if (!login?.email) throw new Error(`${email} is missing from SEED_LOGINS`);
  const role = await prisma.role.findFirst({ where: { organization_id: null, is_system: true, name: roleName, deleted_at: null }, select: { id: true } });
  if (!role) throw new Error(`role ${roleName} not found`);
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
