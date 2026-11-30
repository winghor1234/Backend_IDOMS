import { Router, type Request, type Response } from 'express';
import { idOf } from '@/common/http/params';
import { asyncHandler } from '@/common/utils/asyncHandler';
import { authGuard, requirePermission, validate } from '@/common/middleware';
import { approvalService } from '@/modules/approvals/approval.service';
import { approvalIdParam, listApprovalsQuery, type ListApprovalsQuery } from '@/modules/approvals/approval.schema';

/**
 * Mounted at /api/v1/approvals — the shared queue (ໜ້າອະນຸມັດ). Read-only: decisions are made
 * on the owning resource (e.g. `POST /projects/:id/approve`), which moves its own status.
 */
export const approvalsRoutes = Router();

approvalsRoutes.get(
  '/',
  authGuard,
  requirePermission('approvals.read'),
  validate({ query: listApprovalsQuery }),
  asyncHandler(async (req: Request, res: Response) => {
    res.json(await approvalService.list(req.authContext!.organization.id, req.query as unknown as ListApprovalsQuery));
  }),
);

approvalsRoutes.get(
  '/:id',
  authGuard,
  requirePermission('approvals.read'),
  validate({ params: approvalIdParam }),
  asyncHandler(async (req: Request, res: Response) => {
    res.json(await approvalService.get(req.authContext!.organization.id, idOf(req, 'id')));
  }),
);
