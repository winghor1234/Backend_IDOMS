import Redis, { type RedisOptions } from 'ioredis';
import { env } from '@/config/env';
import { logger } from '@/config/logger';

/**
 * The Redis connection, for the notify queues and nothing else.
 *
 * Deliberately narrow. Realtime fan-out runs on Postgres `LISTEN/NOTIFY` (see
 * `infra/realtime/pg-broker.ts`) and stays there; rate limiting is per-instance in memory. Redis
 * is here to give BullMQ somewhere to keep delayed retries, and the smaller its remit, the
 * smaller the blast radius when it is unavailable.
 *
 * ⚠ Nothing in this process may treat Redis as required. `REDIS_URL` unset is a supported,
 * silent configuration — it is how dev and CI run — and an outage in production must cost
 * redelivery latency, never a lost message and never a failed request. Callers check
 * `isRedisHealthy()` and carry on.
 */

let client: Redis | null = null;
let healthy = false;

/** Live only when a connection is open AND ready. Read before every enqueue. */
export function isRedisHealthy(): boolean {
  return healthy;
}

export function isRedisConfigured(): boolean {
  return env.REDIS_URL.trim().length > 0;
}

/**
 * Options that differ by role, because BullMQ's requirements conflict with a producer's.
 *
 * A producer must FAIL FAST: `enableOfflineQueue: false` plus short timeouts mean an enqueue
 * against a dead Redis rejects in milliseconds instead of buffering commands in memory until the
 * process runs out of it. The request that triggers an enqueue is on that path and must never
 * wait on Redis.
 *
 * A worker must do the opposite. BullMQ's blocking commands (`BRPOPLPUSH` and friends) sit open
 * for seconds by design, so it REQUIRES `maxRetriesPerRequest: null` and refuses a connection
 * configured otherwise.
 */
function optionsFor(role: 'producer' | 'worker'): RedisOptions {
  const base: RedisOptions = {
    lazyConnect: true,
    // A quick first retry, backing off to a 5s ceiling — not an unbounded reconnect storm
    // during an outage.
    retryStrategy: (times: number) => Math.min(times * 500, 5_000),
  };
  if (role === 'worker') return { ...base, maxRetriesPerRequest: null };
  return { ...base, enableOfflineQueue: false, connectTimeout: 2_000, commandTimeout: 2_000 };
}

/**
 * The shared producer connection, or null when Redis is not configured.
 *
 * Never throws: a caller that cannot get a connection must degrade, not fail.
 */
export function getRedis(): Redis | null {
  if (!isRedisConfigured()) return null;
  if (client) return client;

  client = new Redis(env.REDIS_URL, optionsFor('producer'));
  client.on('ready', () => {
    healthy = true;
    logger.info('Redis connected');
  });
  client.on('error', (err: Error) => {
    healthy = false;
    // Debug, not error: during an outage this fires on every retry, and a path designed to
    // survive that should not also flood the log.
    logger.debug({ err: err.message }, 'Redis unavailable');
  });
  client.on('end', () => {
    healthy = false;
  });
  void client.connect().catch(() => {
    // Swallowed on purpose — `lazyConnect` makes this the first attempt and the retry strategy
    // owns everything after it. The `error` handler has already recorded the state.
  });
  return client;
}

/**
 * Resolve once the connection is actually up, or reject on timeout.
 *
 * The API never needs this: it only enqueues opportunistically, behind an `isRedisHealthy()`
 * check, and degrades to the inline path when Redis is down. The EMAIL WORKER cannot degrade
 * that way — with no Redis it has nothing to consume — so it waits here at boot and dies
 * loudly rather than reporting itself healthy while delivering nothing.
 */
export function waitForRedis(timeoutMs = 10_000): Promise<Redis> {
  const redis = getRedis();
  if (!redis) return Promise.reject(new Error('REDIS_URL is not configured.'));
  if (redis.status === 'ready') return Promise.resolve(redis);

  return new Promise((resolve, reject) => {
    const onReady = (): void => {
      cleanup();
      resolve(redis);
    };
    function cleanup(): void {
      clearTimeout(timer);
      redis?.off('ready', onReady);
    }
    const timer = setTimeout(() => {
      cleanup();
      reject(
        new Error(
          // Credentials stripped: this message is logged on every failed boot, and a Redis
          // password in a pod log is a password in whatever ships those logs.
          `Redis at ${env.REDIS_URL.replace(/:[^:@/]*@/, ':***@')} was not ready within ` +
            `${timeoutMs}ms. Is it running, and does this host have a route to it?`,
        ),
      );
    }, timeoutMs);
    redis.on('ready', onReady);
  });
}

/** A connection configured for BullMQ's blocking reads. The caller owns its lifetime. */
export function createWorkerRedis(): Redis | null {
  if (!isRedisConfigured()) return null;
  return new Redis(env.REDIS_URL, optionsFor('worker'));
}

export async function disconnectRedis(): Promise<void> {
  healthy = false;
  if (!client) return;
  const c = client;
  client = null;
  await c.quit().catch(() => c.disconnect());
}
