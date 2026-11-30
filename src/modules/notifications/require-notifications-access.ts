import type { RequestHandler } from 'express';
import { requirePermission } from '@/common/middleware';
import { requirePlatformStaff } from '@/modules/platform-admin/require-platform-staff';

/**
 * The notifications inbox is shared by org members (the portal) and
 * platform staff (the admin-platform console) — two callers with no org in common.
 * Platform-staff tokens carry no `org_id`, so `requirePermission` (which loads org
 * context and 400s without one) can never gate them. Route on whichever identity the
 * token actually carries: an org token still goes through the normal RBAC permission
 * check; an org-less token falls back to the platform-staff gate.
 */
export function requireNotificationsAccess(permission: string): RequestHandler {
  const requireOrgPermission = requirePermission(permission);
  return (req, res, next) => {
    if (req.auth?.orgId) {
      requireOrgPermission(req, res, next);
    } else {
      requirePlatformStaff(req, res, next);
    }
  };
}
