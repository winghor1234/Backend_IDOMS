import { Router } from 'express';
import { asyncHandler } from '@/common/utils/asyncHandler';
import { authGuard, validate } from '@/common/middleware';
import { notifyHistoryController } from '@/modules/notify-history/notify-history.controller';
import {
  listNotifyHistoryQuery,
  notifyHistoryStatsQuery,
  notifyMessageParam,
} from '@/modules/notify-history/notify-history.schema';
import { requirePlatformStaff } from '@/modules/platform-admin/require-platform-staff';
import { requireStaffRole } from '@/modules/platform-admin/require-staff-role';

/**
 * Mounted at /api/v1/platform/notify/history — the send history for the platform console.
 *
 * Gated router-wide on `requirePlatformStaff`, not org RBAC, for the same reason
 * `audit-logs` is: platform-staff tokens carry no `org_id`, so `requirePermission` can
 * never pass for them. The view is cross-org; `organization_id` is a filter, not a boundary.
 *
 * Reading is open to any staffer — answering "did this email go out" is the support job this
 * exists for. Retrying is not: it puts a message back in front of a customer, so it takes
 * the same owner|operator tier as every other write in the notify module.
 */
export const notifyHistoryRoutes = Router();

notifyHistoryRoutes.use(authGuard, requirePlatformStaff);

// Literal before `:messageId`. This console has already been bitten once by a literal
// segment being parsed as an id.
notifyHistoryRoutes.get(
  '/stats',
  validate({ query: notifyHistoryStatsQuery }),
  asyncHandler(notifyHistoryController.stats),
);

notifyHistoryRoutes.get(
  '/',
  validate({ query: listNotifyHistoryQuery }),
  asyncHandler(notifyHistoryController.list),
);

notifyHistoryRoutes.get(
  '/:messageId',
  validate({ params: notifyMessageParam }),
  asyncHandler(notifyHistoryController.detail),
);

/** The opened payload, filtered by `notify-history.redact.ts`. Never returns a `*Url`. */
notifyHistoryRoutes.get(
  '/:messageId/content',
  validate({ params: notifyMessageParam }),
  asyncHandler(notifyHistoryController.content),
);

notifyHistoryRoutes.post(
  '/:messageId/retry',
  requireStaffRole('owner', 'operator'),
  validate({ params: notifyMessageParam }),
  asyncHandler(notifyHistoryController.retry),
);
