import type { Request, Response } from 'express';
import { idOf } from '@/common/http/params';
import { approvalService } from '@/modules/approvals/approval.service';
import type { ListApprovalsQuery } from '@/modules/approvals/approval.schema';

export const approvalsController = {
  /** GET /approvals — the shared approval queue. */
  async list(req: Request, res: Response): Promise<void> {
    res.json(await approvalService.list(req.authContext!.organization.id, req.query as unknown as ListApprovalsQuery));
  },

  /** GET /approvals/:id */
  async get(req: Request, res: Response): Promise<void> {
    res.json(await approvalService.get(req.authContext!.organization.id, idOf(req, 'id')));
  },
};
