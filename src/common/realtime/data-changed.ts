import type { NextFunction, Request, Response } from 'express';
import { emitNotifyEvent } from '@/infra/realtime/event-bus';

/**
 * Live refresh: tell every open screen of the organization that a module's data changed, so
 * they refetch instead of waiting for a page reload. Carries no data — only which module.
 */
export function emitDataChanged(organizationId: bigint, module: string): void {
  emitNotifyEvent({
    orgId: organizationId,
    branchId: null,
    event: { type: 'data.changed', module },
  });
}

/** Router middleware: after any successful write (not GET), broadcast `data.changed`. */
export function broadcastWrites(module: string) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.on('finish', () => {
        const orgId = req.authContext?.organization.id;
        if (orgId != null && res.statusCode < 400) emitDataChanged(orgId, module);
      });
    }
    next();
  };
}
