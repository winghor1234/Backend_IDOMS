import type { Request, Response } from 'express';
import { dataScopeOf } from '@/modules/branches/branch-scope.middleware';
import { orgOf, queryOf, userOf } from '@/common/http/auth-context';
import { idOf } from '@/common/http/params';
import { sendXlsx } from '@/common/utils/xlsx';
import { auditReportService } from '@/modules/audits/audit-report.service';
import type { AuditFilters, HistoryQuery, ListAuditsQuery, YearQuery } from '@/modules/audits/audit.schema';
import { auditService } from '@/modules/audits/audit.service';
import { criterionService } from '@/modules/audits/criterion.service';

const id = (req: Request) => idOf(req, 'id');

export const auditsController = {
  /** GET /audits */
  async list(req: Request, res: Response): Promise<void> {
    res.json(await auditService.list(orgOf(req), await dataScopeOf(req), queryOf<ListAuditsQuery>(req)));
  },
  /** GET /audits/export.xlsx */
  async exportXlsx(req: Request, res: Response): Promise<void> {
    await sendXlsx(res, await auditService.exportXlsx(orgOf(req), await dataScopeOf(req), queryOf<AuditFilters>(req)));
  },
  /** GET /audits/summary */
  async summary(req: Request, res: Response): Promise<void> {
    res.json(await auditReportService.summary(orgOf(req), await dataScopeOf(req), queryOf<YearQuery>(req).year));
  },
  /** GET /audits/history */
  async history(req: Request, res: Response): Promise<void> {
    res.json(await auditReportService.history(orgOf(req), await dataScopeOf(req), queryOf<HistoryQuery>(req)));
  },
  /** GET /audits/history.xlsx */
  async historyXlsx(req: Request, res: Response): Promise<void> {
    await sendXlsx(res, await auditReportService.historyXlsx(orgOf(req), await dataScopeOf(req), queryOf<HistoryQuery>(req)));
  },
  /** GET /audits/options */
  async options(req: Request, res: Response): Promise<void> {
    res.json(await auditReportService.options(orgOf(req), await dataScopeOf(req), queryOf<{ q?: string }>(req).q));
  },
  /** GET /audits/:id */
  async get(req: Request, res: Response): Promise<void> {
    res.json(await auditService.get(orgOf(req), id(req)));
  },
  /** POST /audits */
  async create(req: Request, res: Response): Promise<void> {
    res.status(201).json(await auditService.create(orgOf(req), userOf(req), req.body));
  },
  /** PUT /audits/:id */
  async update(req: Request, res: Response): Promise<void> {
    res.json(await auditService.update(orgOf(req), userOf(req), id(req), req.body));
  },
  /** PUT /audits/:id/marks */
  async saveMarks(req: Request, res: Response): Promise<void> {
    res.json(await auditService.saveMarks(orgOf(req), userOf(req), id(req), req.body));
  },
  /** POST /audits/:id/submit */
  async submit(req: Request, res: Response): Promise<void> {
    res.json(await auditService.submit(orgOf(req), userOf(req), id(req), req.body));
  },
  /** POST /audits/:id/reopen */
  async reopen(req: Request, res: Response): Promise<void> {
    res.json(await auditService.reopen(orgOf(req), userOf(req), id(req), req.body.reason));
  },
  /** POST /audits/:id/evidence */
  async addEvidence(req: Request, res: Response): Promise<void> {
    res.status(201).json(await auditService.addEvidence(orgOf(req), userOf(req), id(req), req.body));
  },
  /** POST /audits/:id/findings/:findingId/resolve */
  async resolveFinding(req: Request, res: Response): Promise<void> {
    res.json(await auditService.resolveFinding(orgOf(req), userOf(req), id(req), idOf(req, 'findingId')));
  },
  /** GET /audits/criteria */
  async criteria(req: Request, res: Response): Promise<void> {
    res.json(await criterionService.library(orgOf(req)));
  },
  /** POST /audits/criteria */
  async createCriterion(req: Request, res: Response): Promise<void> {
    res.status(201).json(await criterionService.create(orgOf(req), userOf(req), req.body));
  },
  /** PUT /audits/criteria/:id */
  async updateCriterion(req: Request, res: Response): Promise<void> {
    res.json(await criterionService.update(orgOf(req), userOf(req), id(req), req.body));
  },
  /** POST /audits/criteria/:id/active */
  async setCriterionActive(req: Request, res: Response): Promise<void> {
    res.json(await criterionService.setActive(orgOf(req), userOf(req), id(req), req.body.active));
  },
  /** PUT /audits/settings */
  async saveSettings(req: Request, res: Response): Promise<void> {
    res.json(await criterionService.saveThresholds(orgOf(req), userOf(req), req.body));
  },
};
