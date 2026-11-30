import { env } from '@/config/env';
import { logger } from '@/config/logger';
import { prisma } from '@/infra/prisma/client';
import { getRedis, isRedisHealthy } from '@/infra/redis/client';
import { Prisma } from '@/generated/prisma/client';
import { enqueueEnvelope } from './notify.queue';
import {
  CONTRACT_VERSION,
  QUEUES,
  laneFor,
  sealedSchema,
  type EmailPayloadType,
  type NotificationEnvelope,
  type NotifyChannel,
  type NotifyLocale,
} from './contract/notify.contract';

/**
 * The relay: everything the fast path dropped, published on a timer.
 *
 * This is what makes "Redis was down when the request came in" cost latency instead of a
 * lost email. `publishNotification` commits the row and then tries to enqueue; when that
 * try fails — Redis down, slow, restarting — the row simply stays PENDING and this picks it
 * up on the next sweep.
 *
 * ─────────────────────────────────────────────────────────────────────────────────────
 * IT FOLLOWS THE SWEEPER DOCTRINE, WITH ONE ADDITION
 *
 *   Every other background task in this codebase is `setInterval` + `unref()` +
 *   `.catch(logger.error)` with no leader election, and the rule is stated outright: do NOT
 *   add leader election. That works there because every statement is an idempotent
 *   conditional UPDATE, so both replicas running the same sweep is harmless.
 *
 *   This one READS THEN ACTS, so it needs one thing those do not: `FOR UPDATE SKIP LOCKED`,
 *   which makes two replicas divide the batch instead of both publishing it. That is a
 *   row-level claim, not leader election — no replica is special, and losing one costs
 *   nothing.
 * ─────────────────────────────────────────────────────────────────────────────────────
 */

/** Sweep cadence while Redis is healthy. */
const IDLE_INTERVAL_MS = 15_000;
/** While a backlog is draining: sweep faster than the idle cadence. */
const DRAINING_INTERVAL_MS = 3_000;

/**
 * Rows claimed per sweep.
 *
 * Bounded on purpose. After a long Redis outage this table can hold tens of thousands of
 * rows, and publishing them in one `addBulk` would spike Redis memory under `noeviction` —
 * turning a recovered outage into a Redis that stops accepting writes. Steady beats fast.
 */
const BATCH_SIZE = 200;

/**
 * How long a row may sit PUBLISHED with no outcome before it is assumed lost.
 *
 * The case this covers: the job made it into Redis, and then Redis restarted without
 * persistence, or was flushed. Nothing else would ever notice.
 */
const STUCK_AFTER_MS = 10 * 60_000;

/**
 * When the CONTENT expires. Matches USAGE_EVENT_RETENTION_DAYS — the outbox is the audit
 * trail for the same events, and it is the window the model docblock's threat model is
 * written against: a reset URL must not outlive it in a backup.
 */
const RETENTION_DAYS = 95;
/**
 * When the ROW expires — the second tier.
 *
 * Deleting the whole row at 95 days meant the send history could never answer a question
 * about last quarter, which is most of what support is asked. So the payload expires on its
 * original schedule and the metadata outlives it: "we emailed this address on that date and
 * it bounced" is not a secret, and by then the ciphertext it came from is gone.
 */
const ROW_RETENTION_DAYS = 395;
/** Retention runs on its own, much slower clock; the sweep itself must stay cheap. */
const PRUNE_EVERY_MS = 60 * 60_000;

interface OutboxRow {
  message_id: string;
  channel: string;
  type: string;
  payload: unknown;
  organization_id: bigint | null;
  user_id: bigint | null;
  request_id: string | null;
  locale: string;
  time_zone: string | null;
  created_at: Date;
}

let timer: NodeJS.Timeout | null = null;
let currentIntervalMs = IDLE_INTERVAL_MS;
let lastPrunedAt = 0;

/**
 * Rebuild the wire envelope from a row.
 *
 * Note what this does NOT do: open the payload. The relay ships the sealed blob through
 * untouched, so this process never needs the decryption key on the recovery path — the
 * whole reason `locale`, `type` and `channel` are columns rather than sealed fields.
 */
function toEnvelope(row: OutboxRow): NotificationEnvelope | null {
  const sealed = sealedSchema.safeParse(row.payload);
  if (!sealed.success) {
    logger.error({ message_id: row.message_id }, 'notify relay: row payload is not a sealed blob');
    return null;
  }
  return {
    v: CONTRACT_VERSION,
    messageId: row.message_id,
    requestId: row.request_id,
    channel: row.channel as NotifyChannel,
    type: row.type,
    occurredAt: row.created_at.toISOString(),
    organizationId: row.organization_id?.toString() ?? null,
    userId: row.user_id?.toString() ?? null,
    locale: row.locale as NotifyLocale,
    timeZone: row.time_zone,
    sealed: sealed.data,
  };
}

/**
 * Claim a batch atomically.
 *
 * PUBLISHED is written BEFORE the enqueue, not after, so two replicas can never pick up the
 * same row. A crash between the claim and the enqueue leaves a row PUBLISHED with nothing
 * queued — which is exactly what `recoverStuck` below exists to find.
 *
 * ⚠ `now()` IS THE WRONG CLOCK HERE — use `UTC_NOW`.
 *
 *   These columns are `TIMESTAMP(3)` with no time zone, and every other writer is Prisma,
 *   which stores UTC. Postgres `now()` returns the server's LOCAL time (`TimeZone` is
 *   Asia/Vientiane in this deployment), so a raw `now()` writes a value seven hours ahead of
 *   everything around it. Three things break, and none of them look like a clock bug:
 *
 *     · `published_at` lands 7h in the future, so the send history shows a message queued
 *       after it was delivered.
 *     · `recoverStuck` compares `published_at` to a cutoff built from a JS Date (UTC). A
 *       row 7h ahead is never older than a 10-minute cutoff, so the stuck sweeper can NEVER
 *       re-arm a relay-published row — the safety net is dead for exactly the rows it exists
 *       to catch.
 *     · `available_at <= now()` compares a UTC column against local time, so a send
 *       scheduled less than 7 hours ahead publishes immediately.
 */
const UTC_NOW = Prisma.sql`(now() AT TIME ZONE 'utc')`;

async function claimBatch(): Promise<OutboxRow[]> {
  return prisma.$queryRaw<OutboxRow[]>(Prisma.sql`
    UPDATE notification_outbox
       SET status = 'PUBLISHED', published_at = ${UTC_NOW}, updated_at = ${UTC_NOW}
     WHERE id IN (
       SELECT id FROM notification_outbox
        WHERE status = 'PENDING' AND available_at <= ${UTC_NOW}
        ORDER BY available_at
        LIMIT ${BATCH_SIZE}
        FOR UPDATE SKIP LOCKED
     )
    RETURNING message_id, channel, type, payload, organization_id, user_id, request_id,
              locale, time_zone, created_at
  `);
}

/** Hand a claim back, so the next sweep retries it rather than waiting for the stuck timer. */
async function releaseClaim(messageIds: string[]): Promise<void> {
  if (messageIds.length === 0) return;
  await prisma.notificationOutbox.updateMany({
    where: { message_id: { in: messageIds }, status: 'PUBLISHED' },
    data: { status: 'PENDING', published_at: null },
  });
}

/**
 * Re-arm anything that was published but never reported.
 *
 * Idempotent by construction, so it needs no coordination: re-publishing collapses onto the
 * same BullMQ jobId, and the worker's dedupe key stops a genuinely-delivered message from
 * going out twice. Worst case this costs a wasted enqueue.
 */
async function recoverStuck(): Promise<number> {
  const cutoff = new Date(Date.now() - STUCK_AFTER_MS);
  const { count } = await prisma.notificationOutbox.updateMany({
    where: { status: 'PUBLISHED', published_at: { lt: cutoff }, completed_at: null },
    data: { status: 'PENDING' },
  });
  if (count > 0) logger.warn({ count }, 'notify relay: re-armed messages with no outcome');
  return count;
}

/**
 * Two-tier expiry: the secret goes first, the record goes much later.
 *
 * Order matters. Purging runs before deleting so a row always passes through the purged
 * state, and a reader that finds `payload: null` with a `payload_purged_at` can say "the
 * content expired" rather than showing an empty message and implying we sent one.
 */
async function prune(): Promise<void> {
  if (Date.now() - lastPrunedAt < PRUNE_EVERY_MS) return;
  lastPrunedAt = Date.now();

  const contentCutoff = new Date(Date.now() - RETENTION_DAYS * 86_400_000);
  const { count: purged } = await prisma.notificationOutbox.updateMany({
    where: {
      created_at: { lt: contentCutoff },
      status: { in: ['SENT', 'FAILED'] },
      payload_purged_at: null,
    },
    data: { payload: Prisma.DbNull, payload_purged_at: new Date() },
  });
  if (purged > 0) {
    logger.info({ count: purged, retention_days: RETENTION_DAYS }, 'notify relay: purged payloads');
  }

  const rowCutoff = new Date(Date.now() - ROW_RETENTION_DAYS * 86_400_000);
  const doomed = await prisma.notificationOutbox.findMany({
    where: { created_at: { lt: rowCutoff }, status: { in: ['SENT', 'FAILED'] } },
    select: { message_id: true },
    take: 1_000,
  });
  if (doomed.length === 0) return;

  const messageIds = doomed.map((row) => row.message_id);
  // Attempts first: `notification_attempt` has no FK (this schema keeps bare id columns), so
  // nothing would cascade and the rows would be orphaned rather than removed.
  await prisma.notificationAttempt.deleteMany({ where: { message_id: { in: messageIds } } });
  const { count } = await prisma.notificationOutbox.deleteMany({
    where: { message_id: { in: messageIds } },
  });
  if (count > 0) {
    logger.info({ count, retention_days: ROW_RETENTION_DAYS }, 'notify relay: pruned');
  }
}

/** One sweep. Exported so a test can drive it without waiting on a timer. */
export async function sweepOutbox(): Promise<{ published: number; recovered: number }> {
  if (!env.NOTIFY_QUEUE) return { published: 0, recovered: 0 };

  // Touch the connection BEFORE reading the latch. `getRedis()` is lazy, so in a process that
  // has not enqueued anything yet — a pod that just booted, which is exactly the case this
  // relay exists to recover — nothing has ever tried to connect and `isRedisHealthy()` is
  // false for that reason alone. Without this line the relay would never sweep at all after a
  // restart, and the backlog it is holding would sit there forever. Non-throwing by contract.
  getRedis();

  // Nothing is claimed while Redis is genuinely down. Claiming would mark rows PUBLISHED that
  // could not be published, and they would then wait out the full stuck timer instead of going
  // on the very next sweep.
  if (!isRedisHealthy()) return { published: 0, recovered: 0 };

  const recovered = await recoverStuck();
  const rows = await claimBatch();
  if (rows.length === 0) {
    await prune();
    return { published: 0, recovered };
  }

  const failed: string[] = [];
  let published = 0;

  for (const row of rows) {
    const envelope = toEnvelope(row);
    if (!envelope) continue; // unparseable — leave it PUBLISHED so it stops cycling
    const lane =
      envelope.channel === 'WHATSAPP'
        ? QUEUES.whatsapp
        : laneFor(envelope.type as EmailPayloadType);
    if (await enqueueEnvelope(lane, envelope)) published += 1;
    else failed.push(row.message_id);
  }

  await releaseClaim(failed);
  if (published > 0) logger.info({ published, failed: failed.length }, 'notify relay: published');

  // Full batch means there is more waiting; tighten the loop until the backlog is gone.
  currentIntervalMs = rows.length === BATCH_SIZE ? DRAINING_INTERVAL_MS : IDLE_INTERVAL_MS;
  return { published, recovered };
}

export function startNotifyRelay(): void {
  if (timer || !env.NOTIFY_QUEUE) return;

  const tick = () => {
    void sweepOutbox()
      .catch((err: unknown) => logger.error({ err }, 'notify relay: sweep failed'))
      .finally(() => {
        if (!timer) return;
        // Rescheduled each tick rather than a fixed interval, so the adaptive cadence above
        // is real. `unref()` on every hop, matching every other sweeper in this process.
        clearTimeout(timer);
        timer = setTimeout(tick, currentIntervalMs);
        timer.unref();
      });
  };

  timer = setTimeout(tick, IDLE_INTERVAL_MS);
  timer.unref();
  logger.info({ intervalMs: IDLE_INTERVAL_MS, batch: BATCH_SIZE }, 'Notify relay started');
}

export function stopNotifyRelay(): void {
  if (timer) clearTimeout(timer);
  timer = null;
}
