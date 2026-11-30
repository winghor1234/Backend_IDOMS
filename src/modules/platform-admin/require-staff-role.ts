import type { RequestHandler } from 'express';
import { UserStatus } from '@/config/constants';
import { asyncHandler } from '@/common/utils/asyncHandler';
import { ForbiddenError, UnauthorizedError } from '@/common/errors';
import { platformAdminRepository } from '@/modules/platform-admin/platform-admin.repository';

/**
 * Danger-zone gate for the platform console. `requirePlatformStaff` authorizes on the
 * binary `is_platform_staff` flag and treats all staff alike; this narrows a specific
 * route to certain `platform_staff_role` tiers.
 *
 * Used sparingly and on purpose. Most of the console is fine for any staffer, but a few
 * actions destroy or lock a paying customer's tenant — org suspend/archive/delete — and
 * those should not be one mis-click away for a support agent. Until a full staff-role →
 * permission map exists (its own project; see staff.service), this is the minimum that
 * stops the console's most destructive buttons from being universally clickable.
 *
 * Composes AFTER `requirePlatformStaff` (which already proved staff + ACTIVE + not
 * deleted), so this only re-reads the role. The re-read is deliberate: like the staff
 * flag itself, a demotion must bite on the next request, not at token expiry.
 *
 * NB: `owner` here is the STAFF tier (owner/operator/finance/support), unrelated to an
 * organization's `role_owner`. Two different authorization systems, same English word —
 * the two must never be confused.
 */
export function requireStaffRole(...roles: [string, ...string[]]): RequestHandler {
  const allowed = new Set(roles);
  return asyncHandler(async (req, _res, next) => {
    if (!req.auth) throw new UnauthorizedError('Not authenticated');
    const user = await platformAdminRepository.findStaffUser(req.auth.userId);
    // The staff+active checks are redundant with requirePlatformStaff but cost one cached
    // read and keep this guard correct even if mounted alone.
    if (!user || !user.is_platform_staff || user.deleted_at || user.status !== UserStatus.ACTIVE) {
      throw new ForbiddenError('Platform staff access required');
    }
    if (!user.platform_staff_role || !allowed.has(user.platform_staff_role)) {
      throw new ForbiddenError('This action requires a higher platform-staff role');
    }
    next();
  });
}
