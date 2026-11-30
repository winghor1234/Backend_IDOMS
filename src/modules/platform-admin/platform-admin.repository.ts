import type { Prisma } from '@/generated/prisma/client';
import { BaseRepository } from '@/infra/prisma';

/**
 * Platform-staff data access — deliberately CROSS-ORG (no tenant scope); every caller
 * is gated by `requirePlatformStaff` at the router level.
 */
export class PlatformAdminRepository extends BaseRepository {
  // ── Staff guard ───────────────────────────────────────────────────────────
  /**
   * The gate re-reads this on EVERY console request, so `status`/`deleted_at` are part
   * of the select rather than a second query: staff access must die the moment the
   * account is suspended or deleted, not at token expiry. `platform_staff_role` rides
   * along for the capability check — same row, no extra round trip.
   */
  findStaffUser(userId: bigint) {
    return this.db.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        is_platform_staff: true,
        platform_staff_role: true,
        status: true,
        deleted_at: true,
      },
    });
  }

  // ── Organizations ─────────────────────────────────────────────────────────
  findOrganizations(where: Prisma.OrganizationWhereInput, skip: number, take: number) {
    return this.db.organization.findMany({ where, orderBy: { created_at: 'desc' }, skip, take });
  }

  /** Total for the paged list — same `where`, no skip/take. */
  countOrganizations(where: Prisma.OrganizationWhereInput) {
    return this.db.organization.count({ where });
  }

  findOrg(orgId: bigint) {
    return this.db.organization.findUnique({ where: { id: orgId } });
  }

  /**
   * Org counts grouped by lifecycle status, for the console's stat-card filter row.
   * One groupBy over the whole (non-deleted) table — the cards are a global tally, so
   * they deliberately ignore the list's search/filter `where`, exactly like
   * `GET /users/stats` on the tenant side.
   */
  async orgCountsByStatus(): Promise<Map<string, number>> {
    const rows = await this.db.organization.groupBy({
      by: ['status'],
      where: { deleted_at: null },
      _count: { _all: true },
    });
    return new Map(rows.map((r) => [String(r.status), r._count._all]));
  }

  /** Memberships still holding an unaccepted invite, across every live org. */
  countPendingInvites() {
    return this.db.organizationMember.count({
      where: {
        deleted_at: null,
        accepted_at: null,
        invitation_token_hash: { not: null },
        organization: { deleted_at: null },
      },
    });
  }

  updateOrganization(orgId: bigint, data: Prisma.OrganizationUncheckedUpdateInput) {
    return this.db.organization.update({ where: { id: orgId }, data });
  }

  /**
   * Accepted, non-deleted members — a HEADCOUNT, not the billable seat count. Deactivated
   * members are included here and pending invites are not, which is the opposite of what
   * `max_users` charges for; see `AdminOrgQuota` / `billableSeatsWhere` for that number.
   */
  countOrgMembers(orgId: bigint) {
    return this.db.organizationMember.count({
      where: { organization_id: orgId, deleted_at: null, accepted_at: { not: null } },
    });
  }


  /**
   * The org's owner membership, for the detail response's Owner card. A narrow `select`
   * rather than the full `withDetails` include used by the members list: the card shows six
   * fields, and there is no reason to load roles to render a name.
   */
  findOrgOwner(orgId: bigint) {
    return this.db.organizationMember.findFirst({
      where: { organization_id: orgId, is_owner: true, deleted_at: null },
      select: {
        id: true,
        user_id: true,
        accepted_at: true,
        status: true,
        user: { select: { email: true, username: true, name: true, status: true } },
      },
    });
  }


  /**
   * Assignable role rows for the invite / change-role / role-filter dropdowns: every
   * global system role plus this org's own custom roles, minus Owner (ownership is
   * transferred, never picked from a dropdown) and inactive rows.
   */
  findOrgRoles(orgId: bigint) {
    return this.db.role.findMany({
      where: {
        ...this.notDeleted,
        is_active: true,
        OR: [{ organization_id: null }, { organization_id: orgId }],
        NOT: { organization_id: null, name: 'Owner' },
      },
      select: { id: true, name: true, is_system: true },
      orderBy: [{ is_system: 'desc' }, { name: 'asc' }],
    });
  }

  /**
   * Member counts for MANY orgs in one query — the list's N+1 fix. The old path fired
   * `countOrgMembers` per org, so a 200-row page was ~200 round trips. Returns a Map keyed by org id; orgs with no members are
   * simply absent (callers default to 0).
   */
  async orgMemberCounts(orgIds: bigint[]): Promise<Map<bigint, number>> {
    if (orgIds.length === 0) return new Map();
    const rows = await this.db.organizationMember.groupBy({
      by: ['organization_id'],
      where: { organization_id: { in: orgIds }, deleted_at: null, accepted_at: { not: null } },
      _count: { _all: true },
    });
    return new Map(rows.map((r) => [r.organization_id, r._count._all]));
  }


  // Staff audit rows are written by `recordAudit` like everything else — see
  // `organizations.service.record` / `members.service.record`. This repository used to
  // hold a second `auditLog.create`, which filled no request context at all, so the one
  // class of change nobody in the business made was also the least legible in the log.

  // ── Staff (platform staff are Users with the global flag, not a separate model) ──
  listStaffUsers() {
    return this.db.user.findMany({
      where: { is_platform_staff: true, deleted_at: null },
      orderBy: { created_at: 'asc' },
    });
  }

  findUserByEmail(email: string) {
    return this.db.user.findUnique({ where: { email } });
  }

  createUser(data: Prisma.UserUncheckedCreateInput) {
    return this.db.user.create({ data });
  }

  /** Grant (role) or revoke (null) cross-org staff access. */
  setStaffAccess(userId: bigint, role: string | null) {
    return this.db.user.update({
      where: { id: userId },
      data: { is_platform_staff: role !== null, platform_staff_role: role },
    });
  }
}

export const platformAdminRepository = new PlatformAdminRepository();
