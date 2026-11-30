import http from 'node:http';
import type { Queue, Worker } from 'bullmq';
import { env } from '@/config/env';
import { logger } from '@/config/logger';
import { disconnectPrisma } from '@/infra/prisma/client';
import {
  disconnectRedis,
  isRedisHealthy,
  waitForRedis,
} from '@/infra/redis/client';
import { setDefaultMaxAttempts } from '@/infra/mail/retry';
import { setMailTransportResolver } from '@/infra/mail/mail.service';
import { probeQueueFor, readSealKey } from '@/infra/notify/contract/notify.contract';
import { CircuitBreaker } from './circuit-breaker';
import { startEmailWorker } from './email.worker';
import { startProbeWorker } from './probe.worker';
import { getWorkerMailProvider, resolveEmailConfig } from './mail-provider';
import { providerReady, renderMetrics } from './metrics';
import { EMAIL_LANES, closeQueues, getQueue, refreshQueueDepth } from './queues';
import { handlePreviewRoute } from './preview/preview.http';
import { handleConfigRoute } from './config.http';

/**
 * The email worker entrypoint.
 *
 * Runs from the SAME image as the API — `node dist/workers/email/index.js` instead of pm2 and
 * `server.ts` — as its own Deployment. That is the whole shape of the decision: one repo
 * and one image, so templates, locales and the wire contract cannot drift between producer
 * and consumer; but two processes, so a worker crash cannot take the API down, a slow SMTP
 * server cannot occupy an API worker, and SIGTERM can drain sends in flight without holding
 * up a rollout.
 *
 * It used to be its own repo (hankha-email-send). That cost a duplicated 7-locale
 * catalogue, a duplicated template tree, a copied contract, and a provider set that could
 * only speak SMTP — while production is configured for SES.
 *
 * What runs here: two lane workers, one circuit-breaker probe, and a small HTTP server for
 * probes, metrics and template preview. No Express — three routes plus the preview seam do
 * not need a framework, and the API's middleware stack has nothing to offer a queue consumer.
 */

const SHUTDOWN_TIMEOUT_MS = 15_000;
const QUEUE_DEPTH_INTERVAL_MS = 15_000;

let shuttingDown = false;
const workers: Worker[] = [];
const probeQueues: Queue[] = [];
let depthTimer: NodeJS.Timeout | null = null;

/**
 * Fail fast and loudly on missing configuration.
 *
 * The API treats an unset REDIS_URL as a supported silent configuration because it has a
 * whole API to serve regardless. This process does not: without a queue it has nothing to
 * do, and a worker that starts, reports itself healthy and quietly delivers nothing is the
 * worst possible failure mode — it looks fine on every dashboard while mail piles up unsent.
 */
function readConfig(): { key: Buffer } {
  const problems: string[] = [];
  if (!env.REDIS_URL) problems.push('REDIS_URL is empty — there is no queue to consume.');
  if (!env.NOTIFY_PAYLOAD_KEY) {
    problems.push(
      'NOTIFY_PAYLOAD_KEY is not set — payloads are sealed and cannot be opened without it. ' +
        'Generate one with: openssl rand -base64 32',
    );
  }
  if (problems.length > 0) {
    for (const problem of problems) logger.error(`startup: ${problem}`);
    process.exit(1);
  }
  // `readSealKey` throws with its own actionable message on a wrong-length key.
  return { key: readSealKey(env.NOTIFY_PAYLOAD_KEY) };
}

function createHttpServer(): http.Server {
  return http.createServer((req, res) => {
    const url = req.url ?? '/';

    // Pure liveness: is the process running. Deliberately checks nothing else — a liveness
    // probe that fails on a Redis outage would restart a pod that is doing exactly what it
    // should, and restart it repeatedly for the length of the outage.
    if (url === '/healthz') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ status: 'ok', service: 'nafri-email-worker' }));
      return;
    }

    // Readiness: should this pod be sent work.
    if (url === '/readyz') {
      const redis = isRedisHealthy();
      const ready = redis && !shuttingDown;
      res.writeHead(ready ? 200 : 503, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ status: ready ? 'ok' : 'degraded', redis, shuttingDown }));
      return;
    }

    if (url === '/metrics') {
      void renderMetrics().then(
        (body) => {
          res.writeHead(200, { 'content-type': 'text/plain; version=0.0.4' });
          res.end(body);
        },
        (error: unknown) => {
          logger.error({ err: String(error) }, 'metrics: render failed');
          res.writeHead(500);
          res.end();
        },
      );
      return;
    }

    // Config and preview read a request body or the database, so both are async and the 404
    // has to move inside the
    // promise — answering synchronously here would close the response before a handler had
    // a chance to claim the route.
    const pathname = url.split('?')[0] ?? '/';
    void (async () => {
      if (await handleConfigRoute(req, res, pathname)) return;
      if (await handlePreviewRoute(req, res, pathname)) return;
      res.writeHead(404, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'not_found' }));
    })().catch((error: unknown) => {
      logger.error({ url, err: String(error) }, 'http: internal handler failed');
      if (!res.headersSent) res.writeHead(500, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'internal_error' }));
    });
  });
}

async function bootstrap(): Promise<void> {
  const { key } = readConfig();

  // BullMQ owns retry from here on. Leaving the in-process budget at 3 would multiply into
  // 15 provider calls per message and hide every transient failure from the circuit breaker,
  // which would then never open during the outage it exists for.
  setDefaultMaxAttempts(1);

  // The send path resolves its transport through this seam instead of `MAIL_PROVIDER` alone,
  // which is what lets the platform console's notify settings reach a live worker.
  setMailTransportResolver(async () => {
    const [provider, config] = await Promise.all([getWorkerMailProvider(), resolveEmailConfig()]);
    return {
      provider,
      defaultFrom: config.defaultFrom.value,
      replyTo: config.replyTo.value,
    };
  });

  // Awaited, not assumed: the producer connection is lazy and fail-fast, so the circuit read
  // below would reject with "Stream isn't writeable" against a socket that is merely still
  // opening.
  const redis = await waitForRedis();

  const lanes = EMAIL_LANES.map((lane) => getQueue(lane)).filter((q): q is Queue => q !== null);

  const breaker = new CircuitBreaker(
    'EMAIL',
    redis,
    {
      threshold: env.CIRCUIT_THRESHOLD,
      openMs: env.CIRCUIT_OPEN_MS,
      maxOpenMs: env.CIRCUIT_MAX_OPEN_MS,
    },
    {
      // Both lanes together: the breaker is about the PROVIDER, and the provider does not
      // know which lane a message arrived on.
      pause: async () => {
        await Promise.all(lanes.map((queue) => queue.pause()));
      },
      resume: async () => {
        await Promise.all(lanes.map((queue) => queue.resume()));
      },
    },
  );

  // A pod that restarts while the circuit is open must not come up with resumed lanes and
  // start draining into a provider that is still down.
  await breaker.reconcileOnBoot();

  for (const lane of EMAIL_LANES) {
    workers.push(startEmailWorker(lane, { redis, key, breaker }));
  }

  const probe = await startProbeWorker(breaker);
  workers.push(probe.worker);
  probeQueues.push(probe.queue);

  providerReady.set({ channel: 'EMAIL' }, 1);

  depthTimer = setInterval(() => {
    void refreshQueueDepth().catch((err: unknown) =>
      logger.warn({ err: String(err) }, 'metrics: queue depth refresh failed'),
    );
  }, QUEUE_DEPTH_INTERVAL_MS);
  depthTimer.unref();

  const server = createHttpServer();
  // Falls back to PORT so k8s needs no extra key: the worker is its own pod there. Locally
  // it must differ from the API's 8080, which is what EMAIL_WORKER_PORT is for.
  const port = env.EMAIL_WORKER_PORT ?? env.PORT;
  await new Promise<void>((resolve) => server.listen(port, resolve));

  // Resolved once here so the boot line reports what is ACTUALLY in force — which of
  // Postgres and this pod's .env answered — rather than what the file says. That one line is
  // what makes "I saved it and nothing changed" diagnosable from the logs alone.
  const config = await resolveEmailConfig();
  logger.info(
    {
      port,
      provider: config.provider.value,
      providerSource: config.provider.source,
      configRevision: config.revision,
      lanes: [...EMAIL_LANES],
      probe: probeQueueFor('EMAIL'),
    },
    'nafri-email-worker listening',
  );

  installShutdown(server);
}

/**
 * Graceful shutdown, in the order `server.ts` established.
 *
 * Readiness flips FIRST so kubernetes stops routing while the drain happens, then
 * `worker.close()` — which waits for jobs already in flight — then connections. The forced
 * timer is `unref()`d so it cannot itself keep the process alive.
 */
function installShutdown(server: http.Server): void {
  const shutdown = (signal: string): void => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, 'shutting down');

    const forced = setTimeout(() => {
      logger.error('forced shutdown after timeout — jobs may be retried elsewhere');
      process.exit(1);
    }, SHUTDOWN_TIMEOUT_MS);
    forced.unref();

    void (async () => {
      if (depthTimer) clearInterval(depthTimer);
      // Awaits active jobs. A job cut short here is not lost — its BullMQ lock lapses and
      // another replica picks it up, and the dedupe key stops that becoming a second email.
      await Promise.all(workers.map((worker) => worker.close().catch(() => undefined)));
      await Promise.all(probeQueues.map((queue) => queue.close().catch(() => undefined)));
      await closeQueues();
      await disconnectRedis();
      await disconnectPrisma().catch(() => undefined);
      await new Promise<void>((resolve) => server.close(() => resolve()));
      logger.info('shutdown complete');
      process.exit(0);
    })();
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('unhandledRejection', (reason) => {
    logger.error({ err: String(reason) }, 'unhandled promise rejection');
  });
  process.on('uncaughtException', (err: Error) => {
    logger.error({ err: err.message, stack: err.stack }, 'uncaught exception');
    process.exit(1);
  });
}

bootstrap().catch((error: unknown) => {
  logger.error(
    { err: error instanceof Error ? error.message : String(error) },
    'email worker startup failed',
  );
  process.exit(1);
});
