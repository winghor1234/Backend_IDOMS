import { broadcastWrites } from '@/common/realtime/data-changed';
import { Router } from 'express';
import { asyncHandler } from '@/common/utils/asyncHandler';
import { authGuard, requireAnyPermission, requirePermission, validate } from '@/common/middleware';
import { obligationsController } from '@/modules/obligations/obligations.controller';
import {
  cancelSchema,
  createObligationSchema,
  decisionSchema,
  listObligationsQuery,
  noteSchema,
  objectionSchema,
  obligationIdParam,
  returnSchema,
  updateObligationSchema,
} from '@/modules/obligations/obligation.schema';
import { recordPaymentSchema } from '@/modules/payments/payment.schema';

/**
 * Mounted at /api/v1/obligations — ລາຍການພັນທະ (ຂັ້ນຕອນທີ 2).
 *   read:    obligations.read
 *   write:   obligations.manage (ຝ່າຍຕິດຕາມພັນທະ) — create, edit, submit, follow up, cancel
 *   decide:  obligations.review / obligations.approve (ຝ່າຍກວດກາ) — the service checks the step
 */
export const obligationsRoutes = Router();
obligationsRoutes.use(broadcastWrites('obligations'));

const read = [authGuard, requirePermission('obligations.read')];
const manage = [authGuard, requirePermission('obligations.manage')];
const decide = [authGuard, requireAnyPermission('obligations.review', 'obligations.approve')];
const byId = validate({ params: obligationIdParam });

obligationsRoutes.get('/', ...read, validate({ query: listObligationsQuery }), asyncHandler(obligationsController.list));
// Literal path BEFORE `/:id`.
obligationsRoutes.get('/types', ...read, asyncHandler(obligationsController.types));
obligationsRoutes.get('/stats', ...read, asyncHandler(obligationsController.stats));
obligationsRoutes.post('/', ...manage, validate({ body: createObligationSchema }), asyncHandler(obligationsController.create));
obligationsRoutes.get('/:id', ...read, byId, asyncHandler(obligationsController.get));
obligationsRoutes.patch(
  '/:id',
  ...manage,
  validate({ params: obligationIdParam, body: updateObligationSchema }),
  asyncHandler(obligationsController.update),
);

obligationsRoutes.post(
  '/:id/submit',
  ...manage,
  validate({ params: obligationIdParam, body: noteSchema }),
  asyncHandler(obligationsController.submit),
);
obligationsRoutes.post(
  '/:id/approve',
  ...decide,
  validate({ params: obligationIdParam, body: decisionSchema }),
  asyncHandler(obligationsController.approve),
);
obligationsRoutes.post(
  '/:id/return',
  ...decide,
  validate({ params: obligationIdParam, body: returnSchema }),
  asyncHandler(obligationsController.returnForFix),
);
obligationsRoutes.post(
  '/:id/collect',
  ...manage,
  validate({ params: obligationIdParam, body: noteSchema }),
  asyncHandler(obligationsController.collect),
);
obligationsRoutes.post(
  '/:id/escalate',
  ...manage,
  validate({ params: obligationIdParam, body: noteSchema }),
  asyncHandler(obligationsController.escalate),
);
obligationsRoutes.post(
  '/:id/payment',
  authGuard,
  requirePermission('payments.record'),
  validate({ params: obligationIdParam, body: recordPaymentSchema }),
  asyncHandler(obligationsController.recordPayment),
);
obligationsRoutes.post(
  '/:id/objections',
  ...manage,
  validate({ params: obligationIdParam, body: objectionSchema }),
  asyncHandler(obligationsController.fileObjection),
);
obligationsRoutes.post(
  '/:id/cancel',
  ...manage,
  validate({ params: obligationIdParam, body: cancelSchema }),
  asyncHandler(obligationsController.cancel),
);
