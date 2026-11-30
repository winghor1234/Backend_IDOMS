import type { Request, Response } from 'express';
import type { ListAuditLogsQuery } from '@/modules/audit-logs/audit-log.schema';
import { auditLogService } from '@/modules/audit-logs/audit-log.service';

/** requirePlatformStaff has run; there is no org to scope by — this is cross-org. */
export const auditLogsController = {
  async list(req: Request, res: Response): Promise<void> {
    res.json(await auditLogService.list(req.query as unknown as ListAuditLogsQuery));
  },
};
