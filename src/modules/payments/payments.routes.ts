import { broadcastWrites } from '@/common/realtime/data-changed';
import { Router } from 'express';
import { asyncHandler } from '@/common/utils/asyncHandler';
import { authGuard, requirePermission, validate } from '@/common/middleware';
import { paymentsController } from '@/modules/payments/payments.controller';
import {
  listPaymentsQuery,
  needEvidenceSchema,
  paymentIdParam,
  verifySchema,
} from '@/modules/payments/payment.schema';

/**
 * Mounted at /api/v1/payments — ການເງິນ (ກວດການຊຳລະ → ປິດພັນທະ).
 *   read:    payments.read
 *   verify:  payments.verify (ຝ່າຍການເງິນ) — confirm + receipt, or ask for more evidence
 * Recording a payment lives on the obligation: POST /obligations/:id/payment (payments.record).
 */
export const paymentsRoutes = Router();
paymentsRoutes.use(broadcastWrites('payments'));

const read = [authGuard, requirePermission('payments.read')];
const verify = [authGuard, requirePermission('payments.verify')];

paymentsRoutes.get('/', ...read, validate({ query: listPaymentsQuery }), asyncHandler(paymentsController.list));
// Literal path BEFORE `/:id`.
paymentsRoutes.get('/summary', ...read, asyncHandler(paymentsController.summary));
paymentsRoutes.get('/:id', ...read, validate({ params: paymentIdParam }), asyncHandler(paymentsController.get));
paymentsRoutes.post(
  '/:id/verify',
  ...verify,
  validate({ params: paymentIdParam, body: verifySchema }),
  asyncHandler(paymentsController.verify),
);
paymentsRoutes.post(
  '/:id/need-evidence',
  ...verify,
  validate({ params: paymentIdParam, body: needEvidenceSchema }),
  asyncHandler(paymentsController.needEvidence),
);
