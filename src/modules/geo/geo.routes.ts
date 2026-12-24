import { Router } from 'express';
import { broadcastWrites } from '@/common/realtime/data-changed';
import { asyncHandler } from '@/common/utils/asyncHandler';
import { authGuard, loadUserOrg, requirePermission, validate } from '@/common/middleware';
import { geoController } from '@/modules/geo/geo.controller';
import { createGeoSchema, geoCheckQuery, geoIdParam, geoNextCodeQuery, geoOptionsQuery, listGeoQuery, updateGeoSchema } from '@/modules/geo/geo.schema';

/**
 * Mounted at /api/v1/geo — ແຂວງ / ເມືອງ / ບ້ານ. Every signed-in member reads (the pickers in
 * registration, reports …); only `geo.manage` (the administrator) edits.
 */
export const geoRoutes = Router();
geoRoutes.use(broadcastWrites('geo'));

/** Any signed-in member of the organization; `loadUserOrg` resolves which organization. */
const read = [authGuard, loadUserOrg];
const manage = [authGuard, requirePermission('geo.manage')];

geoRoutes.get('/options', ...read, validate({ query: geoOptionsQuery }), asyncHandler(geoController.options));
geoRoutes.get('/areas', ...read, validate({ query: listGeoQuery }), asyncHandler(geoController.list));
// Literal path BEFORE `/areas/:id`.
geoRoutes.get('/areas/summary', ...read, asyncHandler(geoController.summary));
geoRoutes.get('/areas/check', ...manage, validate({ query: geoCheckQuery }), asyncHandler(geoController.check));
geoRoutes.get('/areas/next-code', ...manage, validate({ query: geoNextCodeQuery }), asyncHandler(geoController.nextCode));
geoRoutes.get('/areas/:id', ...read, validate({ params: geoIdParam }), asyncHandler(geoController.get));
geoRoutes.post('/areas', ...manage, validate({ body: createGeoSchema }), asyncHandler(geoController.create));
geoRoutes.patch(
  '/areas/:id',
  ...manage,
  validate({ params: geoIdParam, body: updateGeoSchema }),
  asyncHandler(geoController.update),
);
geoRoutes.delete('/areas/:id', ...manage, validate({ params: geoIdParam }), asyncHandler(geoController.remove));
