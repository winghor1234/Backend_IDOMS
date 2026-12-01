import { Router } from 'express';
import { asyncHandler } from '@/common/utils/asyncHandler';
import { authGuard, requirePermission, validate } from '@/common/middleware';
import { approvalsController } from '@/modules/approvals/approvals.controller';
import { approvalIdParam, listApprovalsQuery } from '@/modules/approvals/approval.schema';

/**
 * Mounted at /api/v1/approvals — the shared queue (ໜ້າອະນຸມັດ). Read-only: decisions are made
 * on the owning resource (e.g. `POST /projects/:id/approve`), which moves its own status.
 */
export const approvalsRoutes = Router();

const read = [authGuard, requirePermission('approvals.read')];

approvalsRoutes.get('/', ...read, validate({ query: listApprovalsQuery }), asyncHandler(approvalsController.list));
approvalsRoutes.get('/:id', ...read, validate({ params: approvalIdParam }), asyncHandler(approvalsController.get));
