import type { Request, Response } from 'express';
import { permissionCodesOf } from '@/access';
import { orgOf, userOf } from '@/common/http/auth-context';
import { dataScopeOf } from '@/modules/branches/branch-scope.middleware';
import { dashboardService as svc, type Viewer } from '@/modules/dashboard/dashboard.service';

const viewerOf = async (req: Request): Promise<Viewer> => ({
  userId: userOf(req),
  perms: await permissionCodesOf(req),
  scope: await dataScopeOf(req),
});

export const dashboardController = {
  /** GET /dashboard — the figures behind the signed-in user's KPIs and cards. */
  async summary(req: Request, res: Response): Promise<void> {
    res.json(await svc.summary(orgOf(req), await viewerOf(req)));
  },
  /** GET /dashboard/tasks — "ວຽກຂອງຂ້ອຍ": every record waiting for this user, most urgent first. */
  async tasks(req: Request, res: Response): Promise<void> {
    res.json(await svc.tasks(orgOf(req), await viewerOf(req)));
  },
};
