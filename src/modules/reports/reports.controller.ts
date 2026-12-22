import type { Request, Response } from 'express';
import { dataScopeOf } from '@/modules/branches/branch-scope.middleware';
import { orgOf, queryOf, userOf } from '@/common/http/auth-context';
import { idOf } from '@/common/http/params';
import type { ListExportsQuery, ReportFilters } from '@/modules/reports/report.schema';
import { reportService } from '@/modules/reports/report.service';

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export const reportsController = {
  /** GET /reports/data — every business's figures for the chosen period and filters. */
  async data(req: Request, res: Response): Promise<void> {
    res.json(await reportService.data(orgOf(req), await dataScopeOf(req), queryOf<ReportFilters>(req)));
  },
  async listExports(req: Request, res: Response): Promise<void> {
    res.json(await reportService.listExports(orgOf(req), await dataScopeOf(req), queryOf<ListExportsQuery>(req)));
  },
  async createExport(req: Request, res: Response): Promise<void> {
    res.status(201).json(await reportService.createExport(orgOf(req), userOf(req), await dataScopeOf(req), req.body));
  },
  async exportFile(req: Request, res: Response): Promise<void> {
    const file = await reportService.exportFile(orgOf(req), idOf(req, 'id'));
    res.setHeader('Content-Type', XLSX);
    res.setHeader('Content-Disposition', `attachment; filename="${file.name}"`);
    res.send(file.content);
  },
};
