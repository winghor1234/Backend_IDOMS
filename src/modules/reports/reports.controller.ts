import type { Request, Response } from 'express';
import { sendXlsx } from '@/common/utils/xlsx';
import { reportService } from '@/modules/reports/report.service';
import type { CollectionDetailQuery, CollectionQuery } from '@/modules/reports/report.schema';

const orgOf = (req: Request): bigint => req.authContext!.organization.id;

export const reportsController = {
  /** GET /reports/collection — grouped by sector or province. */
  async collection(req: Request, res: Response): Promise<void> {
    res.json(await reportService.collection(orgOf(req), req.query as unknown as CollectionQuery));
  },

  /** GET /reports/collection/detail — one group: its companies and their obligations. */
  async detail(req: Request, res: Response): Promise<void> {
    res.json(await reportService.detail(orgOf(req), req.query as unknown as CollectionDetailQuery));
  },

  /** GET /reports/collection.xlsx — the same report as an Excel file. */
  async collectionXlsx(req: Request, res: Response): Promise<void> {
    await sendXlsx(res, await reportService.collectionXlsx(orgOf(req), req.query as unknown as CollectionQuery));
  },
};
