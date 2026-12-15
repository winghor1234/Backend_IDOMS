import { Router } from 'express';
import { broadcastWrites } from '@/common/realtime/data-changed';
import { asyncHandler } from '@/common/utils/asyncHandler';
import { authGuard, requirePermission, validate } from '@/common/middleware';
import { periodsController } from '@/modules/periods/periods.controller';
import { calendarQuery, listPeriodsQuery, periodIdParam, planSchema } from '@/modules/periods/period.schema';

/**
 * Mounted at /api/v1/periods — ງວດ ແລະກຳນົດຊຳລະ. Everyone who reads obligations reads periods;
 * only `periods.manage` (the administrator) creates, edits, publishes or closes them.
 */
export const periodsRoutes = Router();
periodsRoutes.use(broadcastWrites('periods'));

const read = [authGuard, requirePermission('obligations.read')];
const manage = [authGuard, requirePermission('periods.manage')];

periodsRoutes.get('/', ...read, validate({ query: listPeriodsQuery }), asyncHandler(periodsController.list));
// Literal paths BEFORE `/:id`.
periodsRoutes.get('/calendar', ...read, validate({ query: calendarQuery }), asyncHandler(periodsController.calendar));
periodsRoutes.post('/plans', ...manage, validate({ body: planSchema }), asyncHandler(periodsController.createPlan));
periodsRoutes.patch(
  '/plans/:id',
  ...manage,
  validate({ params: periodIdParam, body: planSchema }),
  asyncHandler(periodsController.updatePlan),
);
periodsRoutes.get('/:id', ...read, validate({ params: periodIdParam }), asyncHandler(periodsController.get));
periodsRoutes.post('/:id/close', ...manage, validate({ params: periodIdParam }), asyncHandler(periodsController.close));
