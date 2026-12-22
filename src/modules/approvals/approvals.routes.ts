import { Router } from 'express';
import { broadcastWrites } from '@/common/realtime/data-changed';
import { asyncHandler } from '@/common/utils/asyncHandler';
import { authGuard, requirePermission, validate } from '@/common/middleware';
import { approvalsController } from '@/modules/approvals/approvals.controller';
import { scopedById } from '@/modules/branches/branch-scope.middleware';
import { approvalIdParam, listApprovalsQuery } from '@/modules/approvals/approval.schema';
import { commentSchema, historyQuery, previewQuery } from '@/modules/approvals/desk.schema';

/**
 * Mounted at /api/v1/approvals — the shared queue (ຄິວອະນຸມັດ), its history and comments.
 * Decisions are made on the owning resource (e.g. `POST /obligations/:id/approve`), which moves
 * its own status.
 */
export const approvalsRoutes = Router();
approvalsRoutes.use(broadcastWrites('approvals'));

const read = [authGuard, requirePermission('approvals.read')];
const byId = validate({ params: approvalIdParam });

// Branch data scope: a request on another branch's record is 404 on every `/:id…` route.
approvalsRoutes.use('/:id', ...scopedById('approval'));

approvalsRoutes.get('/', ...read, validate({ query: listApprovalsQuery }), asyncHandler(approvalsController.list));
// Literal paths BEFORE `/:id`.
approvalsRoutes.get('/queue', ...read, asyncHandler(approvalsController.queue));
approvalsRoutes.get('/history', ...read, validate({ query: historyQuery }), asyncHandler(approvalsController.history));
approvalsRoutes.get(
  '/history.xlsx',
  ...read,
  validate({ query: historyQuery }),
  asyncHandler(approvalsController.historyXlsx),
);
approvalsRoutes.get('/preview', ...read, validate({ query: previewQuery }), asyncHandler(approvalsController.preview));
approvalsRoutes.get('/:id', ...read, byId, asyncHandler(approvalsController.get));
approvalsRoutes.post(
  '/:id/comments',
  ...read,
  validate({ params: approvalIdParam, body: commentSchema }),
  asyncHandler(approvalsController.addComment),
);
approvalsRoutes.post('/:id/remind', ...read, byId, asyncHandler(approvalsController.remind));
