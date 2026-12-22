import type { Request, Response } from 'express';
import { dataScopeOf } from '@/modules/branches/branch-scope.middleware';
import { permissionCodesOf } from '@/access';
import { orgOf, queryOf, userOf } from '@/common/http/auth-context';
import { idOf } from '@/common/http/params';
import { sendXlsx } from '@/common/utils/xlsx';
import { complaintReportService } from '@/modules/complaints/complaint-report.service';
import type { ExportComplaintsQuery, ListComplaintsQuery, ReportQuery } from '@/modules/complaints/complaint.schema';
import { type Actor, complaintService as svc } from '@/modules/complaints/complaint.service';

const id = (req: Request) => idOf(req, 'id');
const actorOf = async (req: Request): Promise<Actor> => ({
  userId: userOf(req),
  perms: await permissionCodesOf(req),
  scope: await dataScopeOf(req),
});

export const complaintsController = {
  /** GET /complaints */
  async list(req: Request, res: Response): Promise<void> {
    res.json(await svc.list(orgOf(req), await dataScopeOf(req), queryOf<ListComplaintsQuery>(req)));
  },
  /** GET /complaints/export.xlsx */
  async exportXlsx(req: Request, res: Response): Promise<void> {
    await sendXlsx(res, await svc.exportXlsx(orgOf(req), await dataScopeOf(req), queryOf<ExportComplaintsQuery>(req)));
  },
  /** GET /complaints/summary */
  async summary(req: Request, res: Response): Promise<void> {
    res.json(await complaintReportService.summary(orgOf(req), await dataScopeOf(req)));
  },
  /** GET /complaints/report */
  async report(req: Request, res: Response): Promise<void> {
    res.json(await complaintReportService.report(orgOf(req), await dataScopeOf(req), queryOf<ReportQuery>(req)));
  },
  /** GET /complaints/report.xlsx */
  async reportXlsx(req: Request, res: Response): Promise<void> {
    await sendXlsx(res, await complaintReportService.reportXlsx(orgOf(req), await dataScopeOf(req), queryOf<ReportQuery>(req)));
  },
  /** GET /complaints/options */
  async options(req: Request, res: Response): Promise<void> {
    res.json(await complaintReportService.options(orgOf(req), await dataScopeOf(req), queryOf<{ q?: string }>(req).q));
  },
  /** POST /complaints/assign */
  async assign(req: Request, res: Response): Promise<void> {
    res.json(await svc.assign(orgOf(req), await actorOf(req), req.body));
  },
  /** GET /complaints/:id */
  async get(req: Request, res: Response): Promise<void> {
    res.json(await svc.get(orgOf(req), id(req), await actorOf(req)));
  },
  /** POST /complaints */
  async create(req: Request, res: Response): Promise<void> {
    res.status(201).json(await svc.create(orgOf(req), await actorOf(req), req.body));
  },
  /** PUT /complaints/:id */
  async update(req: Request, res: Response): Promise<void> {
    res.json(await svc.update(orgOf(req), await actorOf(req), id(req), req.body));
  },
  /** POST /complaints/:id/receive */
  async receive(req: Request, res: Response): Promise<void> {
    res.json(await svc.step(orgOf(req), await actorOf(req), id(req), 'receive'));
  },
  /** POST /complaints/:id/review */
  async review(req: Request, res: Response): Promise<void> {
    res.json(await svc.step(orgOf(req), await actorOf(req), id(req), 'review'));
  },
  /** POST /complaints/:id/start */
  async start(req: Request, res: Response): Promise<void> {
    res.json(await svc.step(orgOf(req), await actorOf(req), id(req), 'start'));
  },
  /** POST /complaints/:id/entries */
  async addEntry(req: Request, res: Response): Promise<void> {
    res.status(201).json(await svc.addEntry(orgOf(req), await actorOf(req), id(req), req.body));
  },
  /** POST /complaints/:id/resolve */
  async resolve(req: Request, res: Response): Promise<void> {
    res.json(await svc.resolve(orgOf(req), await actorOf(req), id(req), req.body));
  },
  /** POST /complaints/:id/reject */
  async reject(req: Request, res: Response): Promise<void> {
    res.json(await svc.reject(orgOf(req), await actorOf(req), id(req), req.body.reason));
  },
  /** POST /complaints/:id/close */
  async close(req: Request, res: Response): Promise<void> {
    res.json(await svc.close(orgOf(req), await actorOf(req), id(req), req.body.note));
  },
  /** PUT /complaints/:id/business */
  async link(req: Request, res: Response): Promise<void> {
    res.json(await svc.link(orgOf(req), await actorOf(req), id(req), req.body.project_id));
  },
  /** POST /complaints/:id/files */
  async addFile(req: Request, res: Response): Promise<void> {
    res.status(201).json(await svc.addFile(orgOf(req), await actorOf(req), id(req), req.body.file_id));
  },
};
