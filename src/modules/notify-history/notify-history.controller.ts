import type { Request, Response } from 'express';
import { notifyHistoryService } from '@/modules/notify-history/notify-history.service';
import type {
  ListNotifyHistoryQuery,
  NotifyHistoryStatsQuery,
  NotifyMessageParam,
} from '@/modules/notify-history/notify-history.schema';

/** requirePlatformStaff has run for every handler; this view is cross-org by design. */
export const notifyHistoryController = {
  async list(req: Request, res: Response): Promise<void> {
    res.json(await notifyHistoryService.list(req.query as unknown as ListNotifyHistoryQuery));
  },

  async stats(req: Request, res: Response): Promise<void> {
    res.json(await notifyHistoryService.stats(req.query as unknown as NotifyHistoryStatsQuery));
  },

  async detail(req: Request, res: Response): Promise<void> {
    const { messageId } = req.params as unknown as NotifyMessageParam;
    res.json(await notifyHistoryService.detail(messageId));
  },

  async content(req: Request, res: Response): Promise<void> {
    const { messageId } = req.params as unknown as NotifyMessageParam;
    res.json(await notifyHistoryService.content(messageId));
  },

  async retry(req: Request, res: Response): Promise<void> {
    const { messageId } = req.params as unknown as NotifyMessageParam;
    res.json(await notifyHistoryService.retry(messageId));
  },
};
