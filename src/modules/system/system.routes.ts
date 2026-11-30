import { Router } from 'express';
import { systemController } from '@/modules/system/system.controller';
import { activityRoutes, historyRoutes } from '@/modules/system/activity/activity.routes';

/**
 * Mounted at /api/v1/system.
 *
 * `/health` is deliberately unauthenticated — a reachability + version probe browser
 * clients can hit through the `/api/v1` proxy (the root `/healthz` is for infra only).
 * Everything else under here IS authenticated and carries its own guards; the router
 * itself stays open so adding an auth middleware at this level can never silently
 * close the health probe.
 */
export const systemRoutes = Router();

systemRoutes.get('/health', systemController.health);

// The org-wide change history. Guards live on the child routers.
systemRoutes.use('/activity', activityRoutes);
systemRoutes.use('/history', historyRoutes);
