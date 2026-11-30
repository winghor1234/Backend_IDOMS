import type { PrismaClient } from '@/generated/prisma/client';
import { pick } from './generate';
import type { SeededOrg } from './organizations';
import { roleKey } from './roles';
import { idFor, remember, resolveByNaturalKey } from './registry';
import { SATELLITE_OWNERS } from './users';

/**
 * Light per-satellite-org data (the 19 non-flagship orgs): owner membership,
 * session and one custom Role. This makes each org feel real AND
 * lifts Role and OrganizationMember past ≥20 with genuine cross-org data (the
 * flagship alone can't for the per-org-realistic models).
 *
 * Idempotent. Runs after roles/users/orgs exist.
 */
export async function seedSatellites(prisma: PrismaClient, orgIds: Map<string, SeededOrg>, idByEmail: Map<string, bigint>): Promise<void> {
  const ownerRoleId = idFor(roleKey('role_owner'));
  const perms = await prisma.permission.findMany({ select: { id: true }, take: 3 });
  const sessionExpiry = new Date('2026-12-31T00:00:00Z');

  let members = 0;
  let roles = 0;

  for (const [oi, sat] of SATELLITE_OWNERS.entries()) {
    const org = orgIds.get(sat.slug);
    const userId = idByEmail.get(sat.email);
    if (!org || userId === undefined) continue;

    // ── Owner membership + session + PIN ─────────────────────────
    const member = await prisma.organizationMember.upsert({
      where: { user_id_organization_id: { user_id: userId, organization_id: org.orgId } },
      update: { role_id: ownerRoleId, is_owner: true, accepted_at: new Date('2026-02-01T00:00:00Z') },
      create: { user_id: userId, organization_id: org.orgId, role_id: ownerRoleId, is_owner: true, accepted_at: new Date('2026-02-01T00:00:00Z') },
    });
    members += 1;
    await resolveByNaturalKey(`session_sat_${sat.slug}`, {
      find: () => prisma.session.findFirst({ where: { user_id: userId, refresh_token_hash: `seed-sat-${sat.slug}` } }),
      update: (id) => prisma.session.update({ where: { id }, data: { expires_at: sessionExpiry, organization_id: org.orgId } }),
      create: () => prisma.session.create({ data: { user_id: userId, organization_id: org.orgId, refresh_token_hash: `seed-sat-${sat.slug}`, expires_at: sessionExpiry, device_info: 'Seed script', ip_address: '127.0.0.1' } }),
    });
    // ── One custom Role per org (org-scoped) + a couple grants ────────────────────
    const roleName = pick(['ຜູ້ດູແລລະບົບ (Administrator)', 'ຫົວໜ້າທີມ (Team Lead)', 'ພະນັກງານ (Staff)', 'ຜູ້ຈັດການສາຂາ (Branch Manager)'], oi);
    const role = await resolveByNaturalKey(`role_sat_${sat.slug}`, {
      find: () => prisma.role.findFirst({ where: { organization_id: org.orgId, name: roleName } }),
      update: (id) => prisma.role.update({ where: { id }, data: { name: roleName, description: 'Custom org role', is_system: false } }),
      create: () => prisma.role.create({ data: { organization_id: org.orgId, name: roleName, description: 'Custom org role', is_system: false } }),
    });
    roles += 1;
    await prisma.rolePermission.deleteMany({ where: { role_id: role.id } });
    if (perms.length > 0) {
      await prisma.rolePermission.createMany({ data: perms.map((p) => ({ role_id: role.id, permission_id: p.id })), skipDuplicates: true });
    }

    remember(`satmember_${sat.slug}`, member.id);
  }

  console.log(`  ✓ satellites: ${members} owner members, ${roles} custom roles across ${SATELLITE_OWNERS.length} orgs`);
}
