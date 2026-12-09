import type { Prisma } from '@/generated/prisma/client';
import { AuditAction } from '@/generated/prisma/client';
import { AUDIT_ENTITY, diffRecords, recordAudit } from '@/common/audit';
import {
  BadRequestError,
  ConflictError,
  NotFoundError,
  TrashedRecordConflictError,
  ValidationError,
} from '@/common/errors';
import { paginate, type Paginated, type PaginationParams } from '@/common/utils/pagination';
import { DANGER_ZONE_CODES, isKnownPermissionCode } from '@/config/permissions';
import { type RoleRepository, roleRepository } from '@/modules/roles/role.repository';
import type { CreateRoleInput, UpdateRoleInput } from '@/modules/roles/role.schema';
import type { PermissionView, RoleMemberView, RoleView } from '@/modules/roles/role.types';

type RoleWithPerms = Prisma.RoleGetPayload<{
  include: { permissions: { include: { permission: true } }; _count: { select: { members: true } } };
}>;

/**
 * The catalog constant is the source of truth for which permission codes exist. A `permission`
 * row outlives a code that was removed from it (seeding only upserts), and `validateCodes`
 * rejects such a code on save — so offering it, or handing it back as a grant, would set the
 * permission editor up to fail on "select all" or on re-saving an untouched role.
 */
function catalogCodes(role: RoleWithPerms): string[] {
  return role.permissions.map((rp) => rp.permission.code).filter(isKnownPermissionCode);
}

/** What a role grants right now — nothing while it is deactivated (its members lose access at once). */
function grantedCodes(role: Pick<RoleWithPerms, 'is_active' | 'permissions'>): string[] {
  if (!role.is_active) return [];
  return role.permissions.map((rp) => rp.permission?.code).filter((c): c is string => Boolean(c));
}

function toView(role: RoleWithPerms): RoleView {
  return {
    id: role.id,
    organization_id: role.organization_id,
    name: role.name,
    description: role.description,
    is_system: role.is_system,
    is_active: role.is_active,
    member_count: role._count?.members ?? 0,
    permission_codes: catalogCodes(role),
    created_at: role.created_at.toISOString(),
  };
}

/**
 * Role/permission management. Reference contracts, nodejs discipline: every write
 * validates against the DB catalog, blocks danger-zone grants, and refuses to touch
 * system roles. Services throw AppError; the router maps them to HTTP.
 */
export class RoleService {
  constructor(private readonly repo: RoleRepository = roleRepository) {}

  /** Effective permission codes for a role — the RBAC guard's hot path. */
  async getPermissionCodes(roleId: bigint | null | undefined): Promise<string[]> {
    if (!roleId) return [];
    const role = await this.repo.findWithPermissions(roleId);
    return role ? grantedCodes(role) : [];
  }

  /**
   * The role's identity AND its codes in ONE query — what `/me` needs to both gate the UI
   * and name the role the member holds. `findWithPermissions` already loads the whole row
   * and `getPermissionCodes` throws everything but the codes away, so this costs no extra
   * round trip. Kept separate from `getPermissionCodes` rather than widening it: that one
   * is the RBAC guard's hot path and has callers that want nothing but the array.
   *
   * The shape is declared inline rather than imported from `@/modules/me` — modules never
   * import each other's types; `me` depends on `roles`, not the reverse.
   */
  async getEffectiveRole(
    roleId: bigint | null | undefined,
  ): Promise<{ role: { id: bigint; name: string } | null; codes: string[] }> {
    if (!roleId) return { role: null, codes: [] };
    const role = await this.repo.findWithPermissions(roleId);
    if (!role) return { role: null, codes: [] };
    return { role: { id: role.id, name: role.name }, codes: grantedCodes(role) };
  }

  async listRoles(organizationId: bigint, params: PaginationParams): Promise<Paginated<RoleView>> {
    const [items, total] = await this.repo.listForOrg(organizationId, params.limit, params.offset);
    return paginate(items.map(toView), total, params);
  }

  async getRole(organizationId: bigint, roleId: bigint): Promise<RoleView> {
    const role = await this.repo.findVisible(organizationId, roleId);
    if (!role) throw new NotFoundError('Role not found');
    return toView(role);
  }

  /** GET /roles/:id/members — who holds the role in this org (the detail page's aside). */
  async listMembers(organizationId: bigint, roleId: bigint): Promise<RoleMemberView[]> {
    const role = await this.repo.findVisible(organizationId, roleId);
    if (!role) throw new NotFoundError('Role not found');
    const rows = await this.repo.listMembers(organizationId, roleId);
    return rows.map(({ user }) => ({ user_id: user.id, name: user.name, email: user.email, avatar_url: user.avatar_url }));
  }

  async listPermissions(): Promise<PermissionView[]> {
    const perms = await this.repo.listPermissions();
    return perms
      .filter((p) => isKnownPermissionCode(p.code))
      .map((p) => ({ id: p.id, code: p.code, module: p.module, description: p.description }));
  }

  /** Reject danger-zone + unknown codes; dedupe. Validated against the catalog constant. */
  private validateCodes(codes: string[]): string[] {
    const unique = [...new Set(codes)];
    const danger = unique.filter((c) => DANGER_ZONE_CODES.includes(c));
    if (danger.length) {
      throw new ValidationError('These permissions are reserved for the Owner and cannot be granted.', { codes: danger });
    }
    const unknown = unique.filter((c) => !isKnownPermissionCode(c));
    if (unknown.length) throw new ValidationError('Unknown permission codes.', { codes: unknown });
    return unique;
  }

  /**
   * Name availability, checked against LIVE *and* trashed rows.
   *
   * `@@unique([organization_id, name])` is not partial on `deleted_at`, so a trashed role still
   * owns its name — without this, reusing it fails on a constraint that names a record the user
   * has no way to see. `excludeRoleId` lets a rename ignore the row being renamed.
   */
  private async assertNameAvailable(
    organizationId: bigint,
    name: string,
    excludeRoleId?: bigint,
  ): Promise<void> {
    const existing = await this.repo.findAnyIncludingDeleted(organizationId, name);
    if (!existing || existing.id === excludeRoleId) return;
    if (existing.deleted_at) {
      const label = existing.name.trim() || `#${existing.id}`;
      throw new TrashedRecordConflictError(
        `The role "${label}" is in the trash. Restore it, or delete it permanently, to use this name again.`,
        {
          resource: 'roles',
          field: 'name',
          value: name,
          trashed_id: existing.id.toString(),
          trashed_label: label,
        },
      );
    }
    throw new ConflictError('A role with that name already exists');
  }

  private async resolvePermissionIds(codes: string[]): Promise<bigint[]> {
    if (codes.length === 0) return [];
    const rows = await this.repo.findPermissionIdsByCodes(codes);
    return rows.map((p) => p.id);
  }

  async createRole(organizationId: bigint, input: CreateRoleInput): Promise<RoleView> {
    const codes = this.validateCodes(input.permission_codes);
    await this.assertNameAvailable(organizationId, input.name);
    const permissionIds = await this.resolvePermissionIds(codes);
    const role = await this.repo.create(organizationId, {
      name: input.name,
      description: input.description ?? null,
      permissionIds,
    });

    recordAudit({
      action: AuditAction.CREATE,
      entityType: AUDIT_ENTITY.ROLE,
      entityId: role.id,
      entityLabel: role.name,
      after: { name: role.name, description: role.description, permission_codes: codes },
      summaryKey: 'audit.summary.role_created',
      summaryParams: { role: role.name },
    });
    return toView(role);
  }

  async updateRole(organizationId: bigint, roleId: bigint, input: UpdateRoleInput): Promise<RoleView> {
    const existing = await this.repo.findVisible(organizationId, roleId);
    if (!existing) throw new NotFoundError('Role not found');
    if (existing.is_system || existing.organization_id === null) {
      throw new BadRequestError('Cannot modify a system role');
    }
    if (input.name && input.name !== existing.name) {
      await this.assertNameAvailable(organizationId, input.name, roleId);
    }
    let permissionIds: bigint[] | undefined;
    if (input.permission_codes) {
      permissionIds = await this.resolvePermissionIds(this.validateCodes(input.permission_codes));
    }
    const before = toView(existing);
    const role = await this.repo.update(organizationId, roleId, {
      name: input.name,
      description: input.description,
      is_active: input.is_active,
      permissionIds,
    });
    const after = toView(role);
    this.recordRoleChange(before, after);
    return after;
  }

  /**
   * Soft delete. The two guards below are what make it safe to leave the role's permission
   * rows attached while it sits in the trash: a system role can never be deleted, and a role
   * with members can never be deleted — so a trashed role provably grants nothing to nobody.
   */
  async deleteRole(organizationId: bigint, roleId: bigint, userId: bigint | null): Promise<void> {
    const existing = await this.repo.findVisible(organizationId, roleId);
    if (!existing) throw new NotFoundError('Role not found');
    if (existing.is_system || existing.organization_id === null) {
      throw new BadRequestError('Cannot delete a system role');
    }
    const members = await this.repo.countMembers(organizationId, roleId);
    if (members > 0) throw new ConflictError(`${members} member(s) still have this role`);
    await this.repo.softDelete(roleId, userId);

    recordAudit({
      action: AuditAction.DELETE,
      entityType: AUDIT_ENTITY.ROLE,
      entityId: existing.id,
      entityLabel: existing.name,
      before: { name: existing.name, permission_codes: existing.permissions.map((rp) => rp.permission.code) },
      summaryKey: 'audit.summary.role_deleted',
      summaryParams: { role: existing.name },
    });
  }

  /**
   * A role edit is recorded as up to TWO events, because "renamed the role" and "gave
   * the role the right to void orders" are different questions with different urgency.
   * Collapsing them into one UPDATE row buries the permission change — which is the one
   * an owner actually needs to see — underneath a name change.
   */
  private recordRoleChange(before: RoleView, after: RoleView): void {
    const had = new Set(before.permission_codes);
    const has = new Set(after.permission_codes);
    const granted = after.permission_codes.filter((c) => !had.has(c));
    const revoked = before.permission_codes.filter((c) => !has.has(c));

    if (granted.length > 0 || revoked.length > 0) {
      recordAudit({
        action: granted.length > 0 ? AuditAction.PERMISSION_GRANT : AuditAction.PERMISSION_REVOKE,
        entityType: AUDIT_ENTITY.ROLE,
        entityId: after.id,
        entityLabel: after.name,
        changes: [
          ...granted.map((code) => ({ field: 'permission', from: null, to: code })),
          ...revoked.map((code) => ({ field: 'permission', from: code, to: null })),
        ],
        summaryKey: granted.length > 0 ? 'audit.summary.permission_granted' : 'audit.summary.permission_revoked',
        summaryParams: { role: after.name, count: granted.length + revoked.length },
      });
    }

    const changes = diffRecords(
      { name: before.name, description: before.description, is_active: before.is_active },
      { name: after.name, description: after.description, is_active: after.is_active },
    );
    if (changes.length > 0) {
      recordAudit({
        action: AuditAction.UPDATE,
        entityType: AUDIT_ENTITY.ROLE,
        entityId: after.id,
        entityLabel: after.name,
        changes,
        summaryKey: 'audit.summary.updated',
        summaryParams: { role: after.name },
      });
    }
  }
}

export const roleService = new RoleService();
