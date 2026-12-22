import { Router } from 'express';
import { inBranch, scopedById } from '@/modules/branches/branch-scope.middleware';
import { broadcastWrites } from '@/common/realtime/data-changed';
import { asyncHandler } from '@/common/utils/asyncHandler';
import { authGuard, requirePermission, validate } from '@/common/middleware';
import { extensionSchema } from '@/modules/obligations/obligation.schema';
import { extensionsController } from '@/modules/extensions/extensions.controller';
import {
  extensionIdParam,
  extensionOptionsQuery,
  listExtensionsQuery,
} from '@/modules/extensions/extension.schema';

/**
 * Mounted at /api/v1/extensions — ຄຳຮ້ອງເລື່ອນ / ຜ່ອນຜັນ. Read = `obligations.read`; filing and
 * sending = `obligations.manage` (the tracking team). Decisions use the obligation's approval
 * routes (`/obligations/:id/approve|reject`), like every other request on an obligation.
 */
export const extensionsRoutes = Router();
extensionsRoutes.use(broadcastWrites('obligations'));

const read = [authGuard, requirePermission('obligations.read')];
const manage = [authGuard, requirePermission('obligations.manage')];

// Branch data scope: a request of another branch is 404 on every `/:id…` route.
extensionsRoutes.use('/:id', ...scopedById('objection'));

extensionsRoutes.get('/', ...read, validate({ query: listExtensionsQuery }), asyncHandler(extensionsController.list));
// Literal paths BEFORE `/:id`.
extensionsRoutes.get('/options', ...read, validate({ query: extensionOptionsQuery }), asyncHandler(extensionsController.options));
extensionsRoutes.get(
  '/export.xlsx',
  ...read,
  validate({ query: listExtensionsQuery.omit({ limit: true, offset: true }) }),
  asyncHandler(extensionsController.exportXlsx),
);
extensionsRoutes.post(
  '/',
  ...manage,
  validate({ body: extensionSchema }),
  inBranch('obligation', (req) => req.body.obligation_id),
  asyncHandler(extensionsController.create),
);
extensionsRoutes.get('/:id', ...read, validate({ params: extensionIdParam }), asyncHandler(extensionsController.get));
extensionsRoutes.post('/:id/submit', ...manage, validate({ params: extensionIdParam }), asyncHandler(extensionsController.submit));
