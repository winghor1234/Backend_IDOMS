import type { PrismaClient } from '@/generated/prisma/client';
import { ALL_PERMISSIONS, FORMER_ROLE_NAMES, SYSTEM_ROLES } from '@/config/permissions';

/**
 * Permission catalog + system-role seeding — the one place dev/uat/prod agree on how
 * `src/config/permissions.ts` reaches the database. System roles carry
 * `organization_id = null` and are shared by every org, so running this against any
 * environment's `DATABASE_URL` reconciles every org in that environment at once; there
 * is no per-org migration to run.
 */

/** Upserts the full permission catalog (defined in `src/config/permissions.ts`). */
export async function seedPermissions(prisma: PrismaClient): Promise<void> {
  for (const p of ALL_PERMISSIONS) {
    await prisma.permission.upsert({
      where: { code: p.code },
      update: { module: p.module, description: p.description },
      create: { code: p.code, module: p.module, description: p.description },
    });
  }
  console.log(`  ✓ ${ALL_PERMISSIONS.length} permissions`);
}

/**
 * Upserts the system roles (Owner/Admin/Manager/Member) and resets their
 * grants, returning the generated id per role SLUG (`RoleSeed.id`, e.g. `role_member`) so
 * a caller that needs to attach a member to a role (uat's QA org, dev's registry) can
 * resolve it without a second query.
 *
 * `RoleSeed.id` is a stable SLUG, not a primary key — `Role.id` is `autoincrement()`.
 * The lookup is `findFirst`, not an upsert on `@@unique([organization_id, name])`:
 * system roles carry `organization_id = null`, and Postgres treats NULLs as distinct
 * in a unique index, so that constraint would never match an existing system role and
 * every run would insert a duplicate.
 */
export async function seedRoles(prisma: PrismaClient): Promise<Map<string, bigint>> {
  const perms = await prisma.permission.findMany({ select: { id: true, code: true } });
  const idByCode = new Map(perms.map((p) => [p.code, p.id] as const));
  const roleIdBySlug = new Map<string, bigint>();

  for (const role of SYSTEM_ROLES) {
    const names = [role.name, ...(FORMER_ROLE_NAMES[role.name] ?? [])];
    const existing = await prisma.role.findFirst({ where: { organization_id: null, name: { in: names } }, orderBy: { id: 'asc' } });
    const row = existing
      ? await prisma.role.update({
          where: { id: existing.id },
          data: { name: role.name, description: role.description, is_system: true, organization_id: null },
        })
      : await prisma.role.create({
          data: { name: role.name, description: role.description, is_system: true },
        });
    roleIdBySlug.set(role.id, row.id);

    const codes = role.grants === 'ALL' ? ALL_PERMISSIONS.map((p) => p.code) : role.grants;
    const permissionIds = codes.map((c) => idByCode.get(c)).filter((v): v is bigint => v !== undefined);

    // Reset grants → desired set (idempotent).
    await prisma.rolePermission.deleteMany({ where: { role_id: row.id } });
    if (permissionIds.length > 0) {
      await prisma.rolePermission.createMany({
        data: permissionIds.map((permission_id) => ({ role_id: row.id, permission_id })),
        skipDuplicates: true,
      });
    }
  }
  console.log(`  ✓ ${SYSTEM_ROLES.length} system roles + grants`);
  return roleIdBySlug;
}
