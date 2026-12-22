import { broadcastWrites } from '@/common/realtime/data-changed';
import { Router } from 'express';
import { asyncHandler } from '@/common/utils/asyncHandler';
import { authGuard, requireAnyPermission, requirePermission, validate } from '@/common/middleware';
import { inBranch, scopedById } from '@/modules/branches/branch-scope.middleware';
import { obligationsController } from '@/modules/obligations/obligations.controller';
import {
  addDocumentSchema,
  createObligationSchema,
  decisionSchema,
  documentParams,
  exportObligationsQuery,
  followUpSchema,
  listObligationsQuery,
  obligationSummaryQuery,
  noteSchema,
  objectionSchema,
  obligationIdParam,
  reasonSchema,
  returnSchema,
  updateObligationSchema,
  defaultTermsQuery,
} from '@/modules/obligations/obligation.schema';
import { recordPaymentSchema } from '@/modules/payments/payment.schema';

/**
 * Mounted at /api/v1/obligations — ລາຍການພັນທະ (ຂັ້ນຕອນທີ 2).
 *   read:    obligations.read
 *   write:   obligations.manage (ຝ່າຍຕິດຕາມພັນທະ) — create, edit, submit, follow up, cancel
 *   decide:  obligations.review / obligations.approve (ຝ່າຍກວດກາ), or anyone assigned to a workflow
 *            stage (approvals.read) — the approval service checks the open step
 */
export const obligationsRoutes = Router();
obligationsRoutes.use(broadcastWrites('obligations'));

const read = [authGuard, requirePermission('obligations.read')];
const manage = [authGuard, requirePermission('obligations.manage')];
const decide = [authGuard, requireAnyPermission('obligations.review', 'obligations.approve', 'approvals.read')];
const byId = validate({ params: obligationIdParam });

// Branch data scope: an obligation of another branch is 404 on every `/:id…` route.
obligationsRoutes.use('/:id', ...scopedById('obligation'));

obligationsRoutes.get('/', ...read, validate({ query: listObligationsQuery }), asyncHandler(obligationsController.list));
// Literal path BEFORE `/:id`.
obligationsRoutes.get('/types', ...read, asyncHandler(obligationsController.types));
obligationsRoutes.get('/default-terms', ...read, validate({ query: defaultTermsQuery }), inBranch('project', (req) => req.query.project_id), asyncHandler(obligationsController.defaultTerms));
obligationsRoutes.get('/stats', ...read, asyncHandler(obligationsController.stats));
obligationsRoutes.get('/summary', ...read, validate({ query: obligationSummaryQuery }), asyncHandler(obligationsController.summary));
obligationsRoutes.get(
  '/export.xlsx',
  ...read,
  validate({ query: exportObligationsQuery }),
  asyncHandler(obligationsController.exportXlsx),
);
obligationsRoutes.post(
  '/',
  ...manage,
  validate({ body: createObligationSchema }),
  inBranch('project', (req) => req.body.project_id),
  asyncHandler(obligationsController.create),
);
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
  '/:id/withdraw',
  ...manage,
  validate({ params: obligationIdParam, body: reasonSchema }),
  asyncHandler(obligationsController.withdraw),
);
obligationsRoutes.post(
  '/:id/documents',
  ...manage,
  validate({ params: obligationIdParam, body: addDocumentSchema }),
  asyncHandler(obligationsController.addDocument),
);
obligationsRoutes.delete(
  '/:id/documents/:docId',
  ...manage,
  validate({ params: documentParams }),
  asyncHandler(obligationsController.removeDocument),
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
  '/:id/reject',
  ...decide,
  validate({ params: obligationIdParam, body: returnSchema }),
  asyncHandler(obligationsController.reject),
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
  validate({ params: obligationIdParam, body: reasonSchema }),
  asyncHandler(obligationsController.escalate),
);
obligationsRoutes.post(
  '/:id/follow-ups',
  ...manage,
  validate({ params: obligationIdParam, body: followUpSchema }),
  asyncHandler(obligationsController.followUp),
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
  validate({ params: obligationIdParam, body: reasonSchema }),
  asyncHandler(obligationsController.cancel),
);
