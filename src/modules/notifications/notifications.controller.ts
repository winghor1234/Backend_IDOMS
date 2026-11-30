import type { Request, Response } from 'express';
import { idOf } from '@/common/http/params';
import type { ListNotificationsQuery } from '@/modules/notifications/notification.schema';
import { notificationService } from '@/modules/notifications/notification.service';

/**
 * `authGuard` + `requireNotificationsAccess` have run. `req.authContext` is only set for
 * org callers (the RBAC branch of the gate) — platform staff reach here with no org, so
 * `orgId` is nullable throughout and `null` means "this caller's org-less inbox".
 */
export const notificationsController = {
  async list(req: Request, res: Response): Promise<void> {
    const orgId = req.authContext?.organization.id ?? null;
    res.json(await notificationService.list(orgId, req.auth!.userId, req.query as unknown as ListNotificationsQuery));
  },

  async markRead(req: Request, res: Response): Promise<void> {
    const orgId = req.authContext?.organization.id ?? null;
    res.json(await notificationService.markRead(orgId, req.auth!.userId, idOf(req, 'id')));
  },

  async markAllRead(req: Request, res: Response): Promise<void> {
    const orgId = req.authContext?.organization.id ?? null;
    res.json(await notificationService.markAllRead(orgId, req.auth!.userId));
  },
};
