import type { Request, Response } from 'express';
import { dataScopeOf } from '@/modules/branches/branch-scope.middleware';
import type { ImportType } from '@/generated/prisma/client';
import { permissionCodesOf } from '@/access';
import { BadRequestError } from '@/common/errors';
import { orgOf, queryOf, userOf } from '@/common/http/auth-context';
import { idOf } from '@/common/http/params';
import { sendXlsx } from '@/common/utils/xlsx';
import { importReportService } from '@/modules/imports/import-report.service';
import { importRunner } from '@/modules/imports/import.runner';
import type { ListImportsQuery, RowsQuery } from '@/modules/imports/import.schema';
import { importService } from '@/modules/imports/import.service';

const id = (req: Request) => idOf(req, 'id');

export const importsController = {
  async summary(req: Request, res: Response): Promise<void> {
    res.json(await importReportService.summary(orgOf(req), await dataScopeOf(req), await permissionCodesOf(req)));
  },
  async list(req: Request, res: Response): Promise<void> {
    res.json(await importReportService.list(orgOf(req), await dataScopeOf(req), queryOf<ListImportsQuery>(req)));
  },
  async template(req: Request, res: Response): Promise<void> {
    await sendXlsx(res, importReportService.template(req.params.type as ImportType));
  },
  async upload(req: Request, res: Response): Promise<void> {
    if (!req.file) throw new BadRequestError('Choose a file');
    const job = await importService.upload(orgOf(req), userOf(req), await permissionCodesOf(req), req.body.type as ImportType, req.file);
    res.status(201).json(job);
  },
  async get(req: Request, res: Response): Promise<void> {
    res.json(await importService.get(orgOf(req), userOf(req), id(req)));
  },
  async mapping(req: Request, res: Response): Promise<void> {
    res.json(await importService.setMapping(orgOf(req), userOf(req), id(req), req.body));
  },
  async recheck(req: Request, res: Response): Promise<void> {
    res.json(await importService.recheck(orgOf(req), userOf(req), id(req)));
  },
  async rows(req: Request, res: Response): Promise<void> {
    res.json(await importService.rows(orgOf(req), id(req), queryOf<RowsQuery>(req)));
  },
  async patchRow(req: Request, res: Response): Promise<void> {
    res.json(await importService.patchRow(orgOf(req), userOf(req), id(req), Number(req.params.rowNo), req.body));
  },
  async duplicates(req: Request, res: Response): Promise<void> {
    res.json(await importService.setDuplicates(orgOf(req), userOf(req), id(req), req.body.action));
  },
  async cancel(req: Request, res: Response): Promise<void> {
    res.json(await importService.cancel(orgOf(req), userOf(req), id(req)));
  },
  /** Answers at once; the rows are written in the background ("ອອກຈາກໜ້ານີ້ໄດ້"). */
  async commit(req: Request, res: Response): Promise<void> {
    const job = await importService.startCommit(orgOf(req), userOf(req), id(req));
    void importRunner.run(job, req);
    res.status(202).json(await importService.get(orgOf(req), userOf(req), job.id));
  },
  async errorReport(req: Request, res: Response): Promise<void> {
    await sendXlsx(res, await importReportService.errorReport(orgOf(req), id(req)));
  },
};
