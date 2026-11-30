import type { RequestHandler } from 'express';
import { UserStatus } from '@/config/constants';
import { asyncHandler } from '@/common/utils/asyncHandler';
import { ForbiddenError, UnauthorizedError } from '@/common/errors';
import { platformAdminRepository } from '@/modules/platform-admin/platform-admin.repository';

/**
 * Platform-STAFF gate for the operations console. Unlike `requirePermission` (org
 * RBAC), this authorizes on the caller's GLOBAL `is_platform_staff` flag — the console
 * manages ALL organizations and is not tenant-scoped.
 *
 * `authGuard` must run first (it sets `req.auth`). A caller without the flag gets a
 * clean 403 — never a crash. There is no shared staff guard in `src/common/middleware`,
 * so this lives with the only feature that needs it.
 *
 * Three conditions, not one. The flag alone is not enough: this is re-read from the
 * database on every request precisely so that revocation is immediate, and a
 * soft-deleted or non-ACTIVE account must lose console access on the same terms —
 * otherwise deleting a staff member leaves their cross-org access fully intact until
 * someone remembers to also clear the flag.
 */
export const requirePlatformStaff: RequestHandler = asyncHandler(async (req, _res, next) => {
  if (!req.auth) throw new UnauthorizedError('Not authenticated');
  const user = await platformAdminRepository.findStaffUser(req.auth.userId);
  if (!user || !user.is_platform_staff || user.deleted_at || user.status !== UserStatus.ACTIVE) {
    throw new ForbiddenError('Platform staff access required');
  }
  next();
});
