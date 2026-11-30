import type { Request, Response } from 'express';
import { BadRequestError } from '@/common/errors';
import type {
  ActivityFiltersQuery,
  EntityHistoryQuery,
  ListActivityQuery,
} from '@/modules/system/activity/activity.schema';
import { activityService } from '@/modules/system/activity/activity.service';

/** RBAC (`system.activity.read`) and `loadUserOrg` have both run before any of these. */
export const activityController = {
  async list(req: Request, res: Response): Promise<void> {
    const orgId = req.authContext!.organization.id;
    res.json(await activityService.list(req, orgId, req.query as unknown as ListActivityQuery));
  },

  async stats(req: Request, res: Response): Promise<void> {
    const orgId = req.authContext!.organization.id;
    res.json(await activityService.stats(req, orgId, req.query as unknown as ActivityFiltersQuery));
  },

  async facets(req: Request, res: Response): Promise<void> {
    const orgId = req.authContext!.organization.id;
    res.json(await activityService.facets(req, orgId, req.query as unknown as ActivityFiltersQuery));
  },

  async detail(req: Request, res: Response): Promise<void> {
    const orgId = req.authContext!.organization.id;
    const raw = String(req.params.id ?? '');
    if (!/^\d+$/.test(raw)) throw new BadRequestError('Invalid activity id');
    res.json(await activityService.detail(req, orgId, BigInt(raw)));
  },

  async history(req: Request, res: Response): Promise<void> {
    const orgId = req.authContext!.organization.id;
    const { entity_type: entityType, entity_id: entityId } = req.params as {
      entity_type: string;
      entity_id: string;
    };
    const { limit } = req.query as unknown as EntityHistoryQuery;
    res.json(await activityService.history(req, orgId, entityType, entityId, limit));
  },
};
