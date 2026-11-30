import type { Request, Response } from 'express';
import { orgOf } from '@/common/http/params';
import { trashService } from './trash.service';
import type { TrashListQuery, TrashMutationBody } from './trash.schema';

export const trashController = {
  async list(req: Request, res: Response): Promise<void> {
    res.json(await trashService.list(req, orgOf(req), req.query as unknown as TrashListQuery));
  },
  async summary(req: Request, res: Response): Promise<void> {
    res.json(await trashService.summary(req, orgOf(req)));
  },
  async restore(req: Request, res: Response): Promise<void> {
    const body = req.body as TrashMutationBody;
    res.json(await trashService.restore(req, orgOf(req), body.resource, body.ids));
  },
  async purge(req: Request, res: Response): Promise<void> {
    const body = req.body as TrashMutationBody;
    res.json(await trashService.purge(req, orgOf(req), body.resource, body.ids));
  },
};
