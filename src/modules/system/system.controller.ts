import type { Request, Response } from 'express';
import { env } from '@/config/env';

/**
 * System diagnostics controller — port of `app/platform/system/router.py`.
 *
 * BARE response (no `{ success, data }` envelope): the Python route returns a plain
 * `HealthResponse` object and the frontend reads it directly. `environment` mirrors
 * the Python `settings.environment` (development | test | production) via `NODE_ENV`;
 * `version` is the app version; `time` is server-now in ISO-8601 UTC (clock-drift probe).
 */
export const systemController = {
  health(_req: Request, res: Response): void {
    res.json({
      status: 'ok',
      version: env.APP_VERSION,
      environment: env.NODE_ENV,
      time: new Date().toISOString(),
    });
  },
};
