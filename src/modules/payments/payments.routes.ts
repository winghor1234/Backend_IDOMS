import { broadcastWrites } from '@/common/realtime/data-changed';
import { scopedById } from '@/modules/branches/branch-scope.middleware';
import { Router } from 'express';
import { asyncHandler } from '@/common/utils/asyncHandler';
import { authGuard, requirePermission, validate } from '@/common/middleware';
import { paymentsController } from '@/modules/payments/payments.controller';
import {
  exportPaymentsQuery,
  listPaymentsQuery,
  payableQuery,
  paymentIdParam,
  reasonSchema,
  referenceCheckQuery,
  resubmitSchema,
  verifySchema,
} from '@/modules/payments/payment.schema';

/**
 * Mounted at /api/v1/payments — ການເງິນ (ກວດການຊຳລະ → ປິດພັນທະ).
 *   read:    payments.read
 *   record:  payments.record (ຕິດຕາມພັນທະ) — payable obligations, the reference check, resend a slip
 *   verify:  payments.verify (ຝ່າຍການເງິນ) — confirm + receipt, ask for more evidence, or reject
 * Recording a payment lives on the obligation: POST /obligations/:id/payment (payments.record).
 */
export const paymentsRoutes = Router();
paymentsRoutes.use(broadcastWrites('payments'));
// Branch data scope: a payment of another branch is 404 on every `/:id…` route.
paymentsRoutes.use('/:id', ...scopedById('payment'));

const read = [authGuard, requirePermission('payments.read')];
const record = [authGuard, requirePermission('payments.record')];
const verify = [authGuard, requirePermission('payments.verify')];
const byId = { params: paymentIdParam };

paymentsRoutes.get('/', ...read, validate({ query: listPaymentsQuery }), asyncHandler(paymentsController.list));
// Literal paths BEFORE `/:id`.
paymentsRoutes.get('/summary', ...read, asyncHandler(paymentsController.summary));
paymentsRoutes.get('/export.xlsx', ...read, validate({ query: exportPaymentsQuery }), asyncHandler(paymentsController.exportXlsx));
paymentsRoutes.get('/check-reference', ...record, validate({ query: referenceCheckQuery }), asyncHandler(paymentsController.checkReference));
paymentsRoutes.get('/payable', ...record, validate({ query: payableQuery }), asyncHandler(paymentsController.payable));
paymentsRoutes.get('/:id', ...read, validate(byId), asyncHandler(paymentsController.get));
paymentsRoutes.post('/:id/verify', ...verify, validate({ ...byId, body: verifySchema }), asyncHandler(paymentsController.verify));
paymentsRoutes.post('/:id/need-evidence', ...verify, validate({ ...byId, body: reasonSchema }), asyncHandler(paymentsController.needEvidence));
paymentsRoutes.post('/:id/reject', ...verify, validate({ ...byId, body: reasonSchema }), asyncHandler(paymentsController.reject));
paymentsRoutes.post('/:id/resubmit', ...record, validate({ ...byId, body: resubmitSchema }), asyncHandler(paymentsController.resubmit));
