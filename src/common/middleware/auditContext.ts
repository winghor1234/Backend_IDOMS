import type { RequestHandler } from 'express';
import { createAuditState, runWithAuditState } from '@/common/audit/audit-context';
import { flushAudit } from '@/common/audit/audit-recorder';


export const auditContext: RequestHandler = (req, res, next) => {
  const startedAt = Date.now();
  const state = createAuditState(req);

  res.on('finish', () => {
    void flushAudit(state, res.statusCode, Date.now() - startedAt);
  });

  runWithAuditState(state, () => next());
};
