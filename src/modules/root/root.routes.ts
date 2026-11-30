import type { Request, Response } from 'express';
import { Router } from 'express';
import { rootController } from '@/modules/root/root.controller';

/**
 * Service landing page + JSON index. Mounted at the ROOT (not under /api/v1) so
 * hitting the bare host shows system info instead of a 404.
 */
export const rootRoutes = Router();

rootRoutes.get('/', rootController.index);

/**
 * Browsers request /favicon.ico on every visit to the landing page. The page ships
 * its own data-URI icon, so answer 204 here rather than letting the request fall
 * through to `notFoundHandler` and log an error per page load.
 */
rootRoutes.get('/favicon.ico', (_req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'public, max-age=86400');
  res.status(204).end();
});
