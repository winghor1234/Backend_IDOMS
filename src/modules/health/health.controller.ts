import type { Request, Response } from 'express';
import { env } from '@/config/env';
import { getClockOffsetMs, hasMeasuredClockOffset } from '@/infra/clock/clock-skew';
import { checkDatabase } from '@/infra/prisma';

export const healthController = {
  /** Liveness — the process is up. Cheap, no dependencies. */
  live(_req: Request, res: Response): void {
    res.json({ status: 'ok', service: env.APP_NAME, version: env.APP_VERSION });
  },

  /**
   * Readiness — the database is reachable, and this node's clock is close enough to the shared
   * reference clock (the object store when we sign against it, otherwise the database itself) to
   * mint pre-signed URLs and deadlines the rest of the fleet will accept.
   *
   * The clock check is reported ALWAYS but only fails readiness under CLOCK_SKEW_ENFORCE. Skew is
   * a whole-fleet risk: if every node drifted, an always-on guard would empty the Service and take
   * the API down, which is worse than the degraded images it is guarding against. It also never
   * fails on an unmeasured offset — a storage outage would otherwise cascade into a false
   * "this pod is unhealthy" across every replica at once.
   */
  async ready(_req: Request, res: Response): Promise<void> {
    const database = await checkDatabase();

    const offsetSeconds = Math.round(getClockOffsetMs() / 1000);
    const skewKnown = hasMeasuredClockOffset();
    const skewOk = !skewKnown || Math.abs(offsetSeconds) <= env.CLOCK_SKEW_MAX_SECONDS;
    const clockBlocks = env.CLOCK_SKEW_ENFORCE && !skewOk;

    const ok = database && !clockBlocks;
    res.status(ok ? 200 : 503).json({
      status: ok ? 'ok' : 'degraded',
      checks: {
        database: database ? 'up' : 'down',
        clock: !skewKnown ? 'unknown' : skewOk ? 'ok' : 'skewed',
      },
      clock_skew_seconds: skewKnown ? offsetSeconds : null,
    });
  },
};
