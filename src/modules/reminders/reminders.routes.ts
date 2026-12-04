import { broadcastWrites } from '@/common/realtime/data-changed';
import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '@/common/utils/asyncHandler';
import { authGuard, requirePermission, validate } from '@/common/middleware';
import { zId } from '@/common/validation/id-schema';
import { remindersController } from '@/modules/reminders/reminders.controller';

const obligationQuery = z.object({ obligation_id: zId() });

/**
 * Mounted at /api/v1/reminders — ການແຈ້ງເຕືອນພັນທະ. The scheduler (`reminder.scheduler.ts`)
 * does the real work every 15 minutes; these routes show the log and let staff trigger a check.
 */
export const remindersRoutes = Router();
remindersRoutes.use(broadcastWrites('reminders'));

remindersRoutes.get(
  '/',
  authGuard,
  requirePermission('obligations.read'),
  validate({ query: obligationQuery }),
  asyncHandler(remindersController.list),
);
remindersRoutes.post(
  '/run',
  authGuard,
  requirePermission('obligations.manage'),
  validate({ body: obligationQuery }),
  asyncHandler(remindersController.run),
);
