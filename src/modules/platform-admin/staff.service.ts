import type { User } from '@/generated/prisma/client';
import { UserStatus } from '@/config/constants';
import { BadRequestError, NotFoundError } from '@/common/errors';
import { hashPassword } from '@/common/utils/password';
import { type PlatformAdminRepository, platformAdminRepository } from '@/modules/platform-admin/platform-admin.repository';
import type { InviteStaffInput } from '@/modules/platform-admin/platform-admin.schema';
import type { AdminStaffUser } from '@/modules/platform-admin/platform-admin.types';

/**
 * Platform-staff administration.
 *
 * There is no PlatformStaff model: staff are Users carrying the global
 * `is_platform_staff` flag, which `requirePlatformStaff` re-reads from the database on
 * every request. Revoking therefore takes effect immediately, without token rotation.
 *
 * `platform_staff_role` (owner/operator/finance/support) is recorded and displayed but
 * is only enforced by the routes that call `requireStaffRole`; the base guard is binary.
 * Treat it as a label elsewhere until someone builds a staff-role→permission mapping.
 */
export class StaffService {
  constructor(private readonly repo: PlatformAdminRepository = platformAdminRepository) {}

  private toView(u: User): AdminStaffUser {
    return {
      id: u.id,
      email: u.email,
      name: u.name,
      platform_staff_role: u.platform_staff_role,
      is_active: u.status === UserStatus.ACTIVE,
      created_at: u.created_at.toISOString(),
    };
  }

  async list(): Promise<AdminStaffUser[]> {
    return (await this.repo.listStaffUsers()).map((u) => this.toView(u));
  }

  /**
   * Create a new staff account, or promote an existing user to staff.
   *
   * Named "invite" to match the console, but it sets a password directly rather than
   * sending an invitation — that is the shape the console's form posts. The supplied
   * password is used ONLY when creating a brand-new user: promoting an existing
   * account must never let a staff member overwrite that person's password, which
   * would be a credential-reset dressed up as an invite.
   */
  async invite(input: InviteStaffInput): Promise<AdminStaffUser> {
    const email = input.email.trim().toLowerCase();
    const existing = await this.repo.findUserByEmail(email);

    if (existing) {
      if (existing.deleted_at) {
        throw new BadRequestError('That user has been deleted and cannot be granted staff access');
      }
      const promoted = await this.repo.setStaffAccess(existing.id, input.platform_staff_role);
      return this.toView(promoted);
    }

    const created = await this.repo.createUser({
      email,
      name: input.name ?? null,
      password_hash: await hashPassword(input.password),
      status: UserStatus.ACTIVE,
      is_platform_staff: true,
      platform_staff_role: input.platform_staff_role,
    });
    return this.toView(created);
  }

  /**
   * Drop a user's staff access. Self-revocation is refused: the console is staff-only,
   * so revoking yourself locks you out of the very page you would use to undo it, and
   * with one staff account seeded that is a plausible mis-click.
   */
  async revoke(userId: bigint, actorUserId: bigint): Promise<AdminStaffUser> {
    if (userId === actorUserId) {
      throw new BadRequestError('You cannot revoke your own platform-staff access');
    }
    const user = await this.repo.findStaffUser(userId);
    if (!user || !user.is_platform_staff) throw new NotFoundError('Staff user not found');

    return this.toView(await this.repo.setStaffAccess(userId, null));
  }
}

export const staffService = new StaffService();
