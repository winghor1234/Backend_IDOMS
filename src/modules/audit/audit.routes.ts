import { Router } from 'express';
import { asyncHandler } from '@/common/utils/asyncHandler';
import { authGuard, requirePermission, validate } from '@/common/middleware';
import { auditController } from './audit.controller';
import { auditListQuery } from './audit.schema';

const PERM = 'modules.audit';

/** Mounted at /api/v1/audit. Static routes precede `/:id`. */
export const auditRoutes = Router();

// GET /stats must be registered before any `/:id` route.
auditRoutes.get(
  '/stats',
  authGuard,
  requirePermission(PERM),
  asyncHandler(auditController.stats),
);

auditRoutes.get(
  '/',
  authGuard,
  requirePermission(PERM),
  validate({ query: auditListQuery }),
  asyncHandler(auditController.list),
);
