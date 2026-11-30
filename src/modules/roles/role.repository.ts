import type { Prisma } from '@/generated/prisma/client';
import { BaseRepository } from '@/infra/prisma';

/** Member count is always scoped to the current org + excludes soft-deleted members. */
function memberCount(organizationId: bigint) {
  return { select: { members: { where: { organization_id: organizationId, deleted_at: null } } } } satisfies Prisma.RoleCountOutputTypeDefaultArgs;
}

const withPermissions = { permissions: { include: { permission: true } } } satisfies Prisma.RoleInclude;

/**
 * Role is SOFT-deleted — a trashed role is recoverable through the trash kernel.
 *
 * Every read that decides what a role may GRANT or whether it may be ASSIGNED filters
 * `deleted_at: null`; a trashed role must be inert, not merely hidden. Reads that resolve a
 * role NAME for history (`audit.repository.roleNames`, the `role: true` include on member
 * lists) deliberately stay unfiltered — an audit row's whole purpose is to say what was true
 * at the time.
 */
export class RoleRepository extends BaseRepository {
  /**
   * Hot path behind the RBAC guard: resolve a role's permission codes.
   *
   * `findFirst` rather than `findUnique` so the soft-delete filter can be applied — this is
   * the line that stops a trashed role from silently continuing to grant its permissions.
   */
  findWithPermissions(roleId: bigint) {
    return this.db.role.findFirst({ where: { id: roleId, ...this.notDeleted }, include: withPermissions });
  }

  /** A role visible to the org: its own custom role, or a global system role. */
  findVisible(organizationId: bigint, roleId: bigint) {
    return this.db.role.findFirst({
      where: {
        id: roleId,
        ...this.notDeleted,
        OR: [{ organization_id: organizationId }, { organization_id: null, is_system: true }],
      },
      include: { ...withPermissions, _count: memberCount(organizationId) },
    });
  }

  listForOrg(organizationId: bigint, limit: number, offset: number) {
    const where: Prisma.RoleWhereInput = {
      ...this.notDeleted,
      OR: [{ organization_id: null }, { organization_id: organizationId }],
    };
    return Promise.all([
      this.db.role.findMany({
        where,
        orderBy: [{ is_system: 'desc' }, { name: 'asc' }],
        take: limit,
        skip: offset,
        include: { ...withPermissions, _count: memberCount(organizationId) },
      }),
      this.db.role.count({ where }),
    ]);
  }

  /**
   * Name lookup that INCLUDES trashed rows — the ONLY name lookup, deliberately.
   *
   * `@@unique([organization_id, name])` is not partial on `deleted_at`, so a trashed role still
   * owns its name and a create would fail on a constraint naming a record the user cannot see.
   * A live-only variant would let both write paths walk straight into that P2002, so the
   * service decides what a hit means instead (`conflict_with_trashed` vs plain conflict).
   */
  findAnyIncludingDeleted(organizationId: bigint, name: string) {
    return this.db.role.findFirst({ where: { organization_id: organizationId, name } });
  }

  countMembers(organizationId: bigint, roleId: bigint) {
    return this.db.organizationMember.count({
      where: { organization_id: organizationId, role_id: roleId, deleted_at: null },
    });
  }

  listPermissions() {
    return this.db.permission.findMany({ orderBy: [{ module: 'asc' }, { code: 'asc' }] });
  }

  findPermissionIdsByCodes(codes: string[]) {
    return this.db.permission.findMany({ where: { code: { in: codes } }, select: { id: true } });
  }

  create(organizationId: bigint, data: { name: string; description: string | null; permissionIds: bigint[] }) {
    return this.db.role.create({
      data: {
        organization_id: organizationId,
        name: data.name,
        description: data.description,
        is_system: false,
        permissions: { create: data.permissionIds.map((permission_id) => ({ permission_id })) },
      },
      include: { ...withPermissions, _count: memberCount(organizationId) },
    });
  }

  /** Update scalars and (optionally) replace the whole permission set atomically. */
  update(
    organizationId: bigint,
    roleId: bigint,
    data: { name?: string; description?: string | null; is_active?: boolean; permissionIds?: bigint[] },
  ) {
    return this.db.$transaction(async (tx) => {
      if (data.permissionIds) {
        await tx.rolePermission.deleteMany({ where: { role_id: roleId } });
        if (data.permissionIds.length > 0) {
          await tx.rolePermission.createMany({
            data: data.permissionIds.map((permission_id) => ({ role_id: roleId, permission_id })),
          });
        }
      }
      return tx.role.update({
        where: { id: roleId },
        data: {
          ...(data.name !== undefined ? { name: data.name } : {}),
          ...(data.description !== undefined ? { description: data.description } : {}),
          ...(data.is_active !== undefined ? { is_active: data.is_active } : {}),
        },
        include: { ...withPermissions, _count: memberCount(organizationId) },
      });
    });
  }

  /**
   * Soft delete. `RolePermission` rows are left attached rather than removed: the role is
   * deleted only when it has no members, so nothing can read them, and leaving them in place
   * means a restore returns the role with its permission set intact and needs no compensating
   * write. `onDelete: Cascade` still clears them if the row is later purged for real.
   */
  softDelete(roleId: bigint, userId: bigint | null) {
    return this.db.role.update({ where: { id: roleId }, data: this.softDeletePatch(userId) });
  }
}

export const roleRepository = new RoleRepository();
