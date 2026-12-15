import { broadcastWrites } from '@/common/realtime/data-changed';
import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '@/common/utils/asyncHandler';
import { authGuard, requirePermission, validate } from '@/common/middleware';
import { zId } from '@/common/validation/id-schema';
import { remindersController } from '@/modules/reminders/reminders.controller';
import { reminderRulesSchema } from '@/modules/reminders/reminder-settings.schema';

const obligationQuery = z.object({ obligation_id: zId() });

/**
 * Mounted at /api/v1/reminders — ການແຈ້ງເຕືອນພັນທະ. The scheduler (`reminder.scheduler.ts`)
 * does the real work every 15 minutes; these routes show the log and let staff trigger a check.
 * `/rules` = ຕັ້ງຄ່າການເຕືອນ: everyone who reads obligations sees them, `periods.manage` edits.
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
remindersRoutes.get('/rules', authGuard, requirePermission('obligations.read'), asyncHandler(remindersController.rules));
remindersRoutes.put(
  '/rules',
  authGuard,
  requirePermission('periods.manage'),
  validate({ body: reminderRulesSchema }),
  asyncHandler(remindersController.saveRules),
);
