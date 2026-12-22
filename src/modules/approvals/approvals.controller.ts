import type { Request, Response } from 'express';
import { dataScopeOf } from '@/modules/branches/branch-scope.middleware';
import { branchScopeService } from '@/modules/branches/branch-scope.service';
import { orgOf, queryOf, userOf } from '@/common/http/auth-context';
import { idOf } from '@/common/http/params';
import { sendXlsx } from '@/common/utils/xlsx';
import { approvalService } from '@/modules/approvals/approval.service';
import type { ListApprovalsQuery } from '@/modules/approvals/approval.schema';
import type { HistoryQuery, PreviewQuery } from '@/modules/approvals/desk.schema';
import { deskService } from '@/modules/approvals/desk.service';

export const approvalsController = {
  /** GET /approvals — requests by status / type (the dashboard's to-do list). */
  async list(req: Request, res: Response): Promise<void> {
    const scope = await branchScopeService.approvalWhere(orgOf(req), await dataScopeOf(req));
    res.json(await approvalService.list(orgOf(req), scope, queryOf<ListApprovalsQuery>(req)));
  },

  /** GET /approvals/queue — every request waiting for a decision (ຄິວອະນຸມັດ). */
  async queue(req: Request, res: Response): Promise<void> {
    res.json({ items: await deskService.queue(orgOf(req), await dataScopeOf(req)) });
  },

  /** GET /approvals/history — every decision taken (ປະຫວັດການຕັດສິນ). */
  async history(req: Request, res: Response): Promise<void> {
    res.json(await deskService.history(orgOf(req), await dataScopeOf(req), queryOf<HistoryQuery>(req)));
  },

  /** GET /approvals/history.xlsx — the same list as an Excel file. */
  async historyXlsx(req: Request, res: Response): Promise<void> {
    await sendXlsx(res, await deskService.historyXlsx(orgOf(req), await dataScopeOf(req), queryOf<HistoryQuery>(req)));
  },

  /** GET /approvals/preview?type= — the first approver(s) and SLA of a new request. */
  async preview(req: Request, res: Response): Promise<void> {
    res.json(await deskService.preview(orgOf(req), queryOf<PreviewQuery>(req).type));
  },

  /** GET /approvals/:id — the request, the record behind it and the comments. */
  async get(req: Request, res: Response): Promise<void> {
    res.json(await deskService.detail(orgOf(req), idOf(req, 'id')));
  },

  /** POST /approvals/:id/comments */
  async addComment(req: Request, res: Response): Promise<void> {
    res.status(201).json({ items: await deskService.addComment(orgOf(req), userOf(req), idOf(req, 'id'), req.body.body) });
  },

  /** POST /approvals/:id/remind — nudge whoever can decide the open step. */
  async remind(req: Request, res: Response): Promise<void> {
    res.json(await deskService.remind(orgOf(req), idOf(req, 'id')));
  },
};
