import { Router } from 'express';
import { asyncHandler } from '@/common/utils/asyncHandler';
import { authGuard, validate } from '@/common/middleware';
import { auditLogsController } from '@/modules/audit-logs/audit-logs.controller';
import { listAuditLogsQuery } from '@/modules/audit-logs/audit-log.schema';
import { requirePlatformStaff } from '@/modules/platform-admin/require-platform-staff';

/**
 * Mounted at /api/v1/audit-logs. Read-only, cross-organization audit trail for the
 * platform console — gated on `requirePlatformStaff`, not org RBAC: platform-staff
 * tokens carry no `org_id`, so `requirePermission` (which needs org context) always
 * 400ed here. See `requirePlatformStaff`'s doc comment for why that gate exists.
 */
export const auditLogsRoutes = Router();

auditLogsRoutes.get(
  '/',
  authGuard,
  requirePlatformStaff,
  validate({ query: listAuditLogsQuery }),
  asyncHandler(auditLogsController.list),
);
