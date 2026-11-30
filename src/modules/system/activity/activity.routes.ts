import { Router } from 'express';
import { asyncHandler } from '@/common/utils/asyncHandler';
import { authGuard, loadUserOrg, requirePermission, validate } from '@/common/middleware';
import { activityController } from '@/modules/system/activity/activity.controller';
import {
  activityFiltersQuery,
  entityHistoryParams,
  entityHistoryQuery,
  listActivityQuery,
} from '@/modules/system/activity/activity.schema';

const PERM = 'system.activity.read';

/**
 * Mounted at /api/v1/system/activity (plus /api/v1/system/history/:type/:id).
 *
 * Read-only. Nothing here writes to `audit_log` — the recorder does that, from the
 * services that make the changes. Static paths are declared before `/:id` so `/stats`
 * is never swallowed by the detail route.
 */
export const activityRoutes = Router();

activityRoutes.get(
  '/stats',
  authGuard,
  loadUserOrg,
  requirePermission(PERM),
  validate({ query: activityFiltersQuery }),
  asyncHandler(activityController.stats),
);

activityRoutes.get(
  '/facets',
  authGuard,
  loadUserOrg,
  requirePermission(PERM),
  validate({ query: activityFiltersQuery }),
  asyncHandler(activityController.facets),
);

activityRoutes.get(
  '/',
  authGuard,
  loadUserOrg,
  requirePermission(PERM),
  validate({ query: listActivityQuery }),
  asyncHandler(activityController.list),
);

activityRoutes.get(
  '/:id',
  authGuard,
  loadUserOrg,
  requirePermission(PERM),
  asyncHandler(activityController.detail),
);

/**
 * The per-record History drawer. Separate from the list because it is opened from a
 * module table by (type, id) and has no business carrying the list's whole filter set.
 */
export const historyRoutes = Router();

historyRoutes.get(
  '/:entity_type/:entity_id',
  authGuard,
  loadUserOrg,
  requirePermission(PERM),
  validate({ params: entityHistoryParams, query: entityHistoryQuery }),
  asyncHandler(activityController.history),
);
