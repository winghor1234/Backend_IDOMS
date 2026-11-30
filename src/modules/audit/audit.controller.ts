import type { Request, Response } from 'express';
import { orgOf } from '@/common/http/params';
import { auditService } from './audit.service';
import type { AuditListQuery } from './audit.schema';


export const auditController = {
  async list(req: Request, res: Response): Promise<void> {
    res.json(await auditService.list(orgOf(req), req.query as unknown as AuditListQuery));
  },
  async stats(req: Request, res: Response): Promise<void> {
    res.json(await auditService.stats(orgOf(req)));
  },
};
