import type { Server } from 'node:http';
import { createApp } from '@/app';
import { printStartupBanner } from '@/config/banner';
import { env } from '@/config/env';
import { logger } from '@/config/logger';
import { startClockSkewMonitor, stopClockSkewMonitor } from '@/infra/clock/clock-skew';
import { connectPrisma, disconnectPrisma } from '@/infra/prisma';
import { disconnectRedis } from '@/infra/redis/client';
import { startRealtimeBroker } from '@/infra/realtime/event-bus';
import { stopBroker } from '@/infra/realtime/pg-broker';
import { startNotifyRelay, stopNotifyRelay } from '@/infra/notify/notify.relay';
import {
  startNotifyResultsWorker,
  stopNotifyResultsWorker,
} from '@/infra/notify/notify.results.worker';
import { startWebAuthnSweeper } from '@/modules/auth/webauthn/webauthn.sweeper';
import { startObligationGenerator } from '@/modules/obligations/obligation.generator';
import { importRunner } from '@/modules/imports/import.runner';
import { startMessagingScheduler } from '@/modules/messaging/messaging.scheduler';

const SHUTDOWN_TIMEOUT_MS = 15_000;

async function bootstrap(): Promise<void> {
  await connectPrisma();
  const app = createApp();

  // Cross-replica realtime delivery. Without it, notifications reach only the clients that
  // happen to be connected to the replica that published them.
  startRealtimeBroker();

  // Learns how far this node's clock sits from the object store's, so pre-signed URLs are stamped
  // with a date the store accepts even when NTP on the node is unhealthy. See clock-skew.ts.
  startClockSkewMonitor();

  // Clears lapsed WebAuthn challenges. `/auth/webauthn/login/options` is unauthenticated and
  // writes a row per call, so the table would otherwise grow with every abandoned sign-in.
  startWebAuthnSweeper();

  // ການແຈ້ງເຕືອນ: reminder rules queue messages (every 15 min from 08:00 Lao time, deduped) and
  // the dispatcher sends the queue every 30 s (claimed by compare-and-swap) — safe on every replica.
  startMessagingScheduler();

  // ນຳເຂົ້າ Excel: carry on with confirmed imports a restart interrupted (written rows are skipped).
  void importRunner.resume();

  // Automatic obligation cycles (section 5 frequency) once a project's first one is approved.
  // Hourly; a watermark compare-and-swap keeps each cycle single across replicas.
  startObligationGenerator();

  // Publishes outbox rows the request-path enqueue could not — a Redis blip, a slow
  // broker, a crash between COMMIT and enqueue. This is the half that turns "Redis was
  // down when the request came in" from a lost email into a late one, so it runs on every
  // replica: `FOR UPDATE SKIP LOCKED` makes them divide the backlog rather than duplicate it.
  startNotifyRelay();

  // The return path. Workers report SENT/FAILED on `notify-results`; this closes the outbox
  // row and meters the send. Inert unless NOTIFY_QUEUE is on.
  startNotifyResultsWorker();

  const server: Server = app.listen(env.PORT, () => {
    // Dev: a pretty, human-readable boot banner. Prod: one structured event for
    // log collectors (no banner, no secrets).
    if (env.isDev) {
      printStartupBanner();
    } else {
      logger.info(
        { port: env.PORT, env: env.NODE_ENV, docs: env.ENABLE_DOCS },
        `${env.APP_NAME} started on :${env.PORT}`,
      );
    }
  });

  installLifecycleHandlers(server);
}

/**
 * Graceful shutdown: stop accepting connections, drain in-flight requests, then
 * close the DB. A hard timeout guarantees the process exits even if something hangs.
 * The app is otherwise stateless, so restarts/scale events are safe.
 */
function installLifecycleHandlers(server: Server): void {
  let shuttingDown = false;

  const shutdown = (signal: string): void => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, 'Shutting down gracefully');

    const forced = setTimeout(() => {
      logger.error('Forced shutdown after timeout');
      process.exit(1);
    }, SHUTDOWN_TIMEOUT_MS);
    forced.unref();

    server.close(() => {
      void (async () => {
        stopClockSkewMonitor();
        // Before `disconnectRedis()` below, which both of these are holding connections to.
        stopNotifyRelay();
        await stopNotifyResultsWorker();
        await disconnectRedis();
        await stopBroker();
        await disconnectPrisma();
        logger.info('Shutdown complete');
        process.exit(0);
      })();
    });
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('unhandledRejection', (reason) => logger.error({ reason }, 'Unhandled promise rejection'));
  process.on('uncaughtException', (err) => {
    logger.fatal({ err }, 'Uncaught exception — exiting');
    process.exit(1);
  });
}

bootstrap().catch((err) => {
  logger.fatal({ err }, 'Failed to start server');
  process.exit(1);
});
