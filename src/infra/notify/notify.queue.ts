import { Queue } from 'bullmq';
import { env } from '@/config/env';
import { logger } from '@/config/logger';
import { getRedis, isRedisHealthy } from '@/infra/redis/client';
import {
  DELIVERY_JOB_OPTIONS,
  QUEUES,
  type NotificationEnvelope,
  type QueueName,
} from './contract/notify.contract';

/**
 * The producer side of the notify queues.
 *
 * Every failure resolves to "no enqueue", never to a failed request: the add races a 1s
 * timeout and its errors are swallowed. A dropped enqueue costs nothing at all, because the
 * outbox row is already committed and `notify.relay.ts` will publish it on the next sweep.
 * That is the whole reason the outbox exists.
 */

/** An enqueue must never hold up the request that caused it. */
const ENQUEUE_TIMEOUT_MS = 1_000;

const queues = new Map<QueueName, Queue>();

export function isNotifyEnabled(): boolean {
  return env.NOTIFY_QUEUE && getRedis() !== null;
}

function getQueue(name: QueueName): Queue | null {
  if (!isNotifyEnabled()) return null;
  const connection = getRedis();
  if (!connection) return null;

  const existing = queues.get(name);
  if (existing) return existing;

  const queue = new Queue(name, {
    connection,
    // From the contract, not chosen here: a producer that supplies its own options gets
    // BullMQ's default of one attempt, and then the first refused connection dead-letters a
    // message that should simply have been retried.
    defaultJobOptions: { ...DELIVERY_JOB_OPTIONS },
  });
  queues.set(name, queue);
  return queue;
}

/**
 * Hand one envelope to Redis. Fire-and-forget: returns whether it landed, throws never.
 *
 * `lane` is passed in rather than derived, because the caller already knows the channel and
 * WhatsApp has only one lane.
 */
export async function enqueueEnvelope(
  lane: QueueName,
  envelope: NotificationEnvelope,
): Promise<boolean> {
  const queue = getQueue(lane);
  if (!queue || !isRedisHealthy()) return false;

  try {
    await Promise.race([
      queue.add(envelope.type, envelope, {
        // messageId IS the job id, so a replayed request cannot stack a second delivery
        // chain — and the relay re-publishing the same row is a no-op rather than a
        // duplicate email.
        jobId: envelope.messageId,
      }),
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error('enqueue timed out')), ENQUEUE_TIMEOUT_MS),
      ),
    ]);
    return true;
  } catch (err) {
    // Debug, not error: during a Redis outage this fires on every message, and the relay
    // recovers all of them. Logging at error level would turn a handled degradation into
    // pages.
    logger.debug({ err, message_id: envelope.messageId }, 'notify: enqueue skipped');
    return false;
  }
}

/** The results consumer needs the queue handle too; kept here so all Queue objects share a map. */
/**
 * Drop any queued or finished BullMQ job for this message, so the next enqueue is real.
 *
 * ─────────────────────────────────────────────────────────────────────────────────────
 * WHY THIS IS NEEDED, AND WHY ONLY FOR RETRY
 *
 *   `enqueueEnvelope` uses the messageId as the jobId on purpose: the relay re-publishing
 *   a row it already published must be a no-op rather than a second email. But BullMQ keeps
 *   a FAILED job under that same id for `removeOnFail: { age: 86_400 }` — a full day — and
 *   `add()` against an existing id is silently ignored. So without this, an operator's retry
 *   in the 24 hours after a failure sets the row back to PENDING, the relay claims it, marks
 *   it PUBLISHED, adds nothing, and the message sits there until the stuck sweeper re-arms
 *   it into the same dead end. The button would report success and do nothing, forever.
 *
 *   Retry is the one operation that MEANS "yes, do this again", so it is the one place
 *   allowed to clear the id. Everything else keeps the collapse.
 *
 *   All delivery lanes are swept rather than the one `laneFor` currently picks: the extra
 *   calls are two no-ops on a rare operation, and it stays correct if lane routing changes
 *   under a message that is already queued.
 * ─────────────────────────────────────────────────────────────────────────────────────
 */
export async function discardQueuedJob(messageId: string): Promise<boolean> {
  // Deliberately NOT gated on `isRedisHealthy()`, unlike `enqueueEnvelope`.
  //
  // That latch is set by the connection's `ready` event, so it reads false on a client that
  // is merely cold — the same trap `notify.relay.ts` calls out where it touches `getRedis()`
  // before reading it. For an enqueue a false negative is harmless because the relay retries
  // forever. Here it is the whole failure: the discard silently does nothing, the stale job
  // keeps the id, and the retry the operator just asked for never happens. So this reaches
  // for Redis and lets the timeout below decide, rather than trusting a latch that lies cold.
  if (!isNotifyEnabled()) return false;

  const lanes: QueueName[] = [QUEUES.emailFast, QUEUES.emailBulk, QUEUES.whatsapp];
  let removed = false;

  for (const lane of lanes) {
    const queue = getQueue(lane);
    if (!queue) continue;
    try {
      const job = await withTimeout(queue.getJob(messageId));
      if (!job) continue;
      // `remove()` refuses a job that is currently active, which is the correct refusal: a
      // worker is holding it and a retry would race the send it is already doing.
      await withTimeout(job.remove());
      removed = true;
    } catch (err) {
      logger.warn({ err, message_id: messageId, lane }, 'notify: could not discard queued job');
    }
  }

  return removed;
}

/** Same budget an enqueue gets: a dead Redis must not hold up the request that caused it. */
function withTimeout<T>(work: Promise<T>): Promise<T> {
  return Promise.race([
    work,
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error('redis call timed out')), ENQUEUE_TIMEOUT_MS),
    ),
  ]);
}

export function getResultsQueue(): Queue | null {
  return getQueue(QUEUES.results);
}

export async function closeNotifyQueues(): Promise<void> {
  await Promise.all([...queues.values()].map((queue) => queue.close().catch(() => undefined)));
  queues.clear();
}
