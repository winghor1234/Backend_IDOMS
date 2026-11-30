import { Worker } from 'bullmq';
import { env } from '@/config/env';
import { logger } from '@/config/logger';
import { prisma } from '@/infra/prisma/client';
import { createWorkerRedis } from '@/infra/redis/client';
import { QUEUES, parseResult, type NotificationResult } from './contract/notify.contract';

/**
 * The return path: worker outcomes closing outbox rows.
 *
 * Runs in nafri-backend rather than in the sender, because closing a row and metering it both
 * need Postgres and the workers deliberately have no database. Started on both replicas
 * because BullMQ divides the queue between them.
 *
 * Nothing here is on a request path, and a lost result costs an outbox row that stays PUBLISHED
 * until the relay's stuck sweeper re-arms it — at worst a duplicate enqueue that the worker's
 * dedupe key then suppresses. So this worker is allowed to be simple.
 */

/**
 * Where email usage is reported, when something has registered to receive it.
 *
 * Registered rather than imported, exactly as `MailUsageSink` is and for the same reason:
 * `infra/` must not depend on `modules/`, and metering is a module. Null in tests and in any
 * process that never wires it, which makes the meter a no-op rather than something every test
 * has to stub.
 */
export interface NotifyUsageSink {
  onOutcome(input: {
    organizationId: bigint;
    outcome: 'SENT' | 'FAILED';
    kind: 'TRANSACTIONAL' | 'MARKETING';
    template: string;
    /**
     * The natural key: `messageId`.
     *
     * This field is the whole reason the queue does not corrupt the usage meter. Delivery is
     * at-least-once, so a message that fails twice and succeeds on the third attempt reports
     * three outcomes — and with `usage.recorder`'s `dedupeKey ?? randomUUID()` fallback that
     * would be three `usage_event` rows and a tenant charged three times for one email.
     * `createMany({ skipDuplicates: true })` collapses them the moment the key is stable.
     */
    dedupeKey: string;
  }): void;
}

let usageSink: NotifyUsageSink | null = null;

export function setNotifyUsageSink(sink: NotifyUsageSink | null): void {
  usageSink = sink;
}

let worker: Worker<NotificationResult> | null = null;

/** Never throws: a metering bug must not fail a result that already closed its outbox row. */
function meter(result: NotificationResult): void {
  // Unattributed mail is not metered — same rule as the inline path. A password reset belongs
  // to a person rather than a tenant, and counting it against whichever org that person happens to
  // belong to would put usage on an org that did not cause it.
  if (!usageSink || !result.organizationId) return;
  try {
    usageSink.onOutcome({
      organizationId: BigInt(result.organizationId),
      outcome: result.outcome,
      kind: 'TRANSACTIONAL',
      template: result.type,
      dedupeKey: result.messageId,
    });
  } catch {
    // Deliberately empty — see the docblock.
  }
}

/** Apply one result. Exported so a test can drive it without a Redis round trip. */
export async function applyResult(result: NotificationResult): Promise<void> {
  // Absent means final — that is what every result meant before `final` existed, and what
  // an older worker still sends. An interim report is one transient failure on the way to a
  // retry: it belongs in the attempt history and must touch nothing else, because flipping
  // the row to FAILED here would make a message that is still being retried look dead.
  const isFinal = result.final !== false;
  const now = new Date();
  const errorText = result.error ? `${result.error.code}: ${result.error.message}`.slice(0, 1_000) : null;

  // One transaction, so a row can never report an outcome it has no attempt row for.
  const [{ count }, row] = await prisma.$transaction(async (tx) => {
    // `updateMany` rather than `update`, so a result for a row that was pruned or never existed
    // is a no-op instead of a throw that would retry forever against a row that is not coming back.
    const updated = isFinal
      ? await tx.notificationOutbox.updateMany({
          where: { message_id: result.messageId },
          data: {
            status: result.outcome,
            completed_at: now,
            // Distinct from `completed_at`, which is also set on failure.
            ...(result.outcome === 'SENT' ? { sent_at: now } : {}),
            last_error: errorText,
            last_error_permanent: result.error?.permanent ?? null,
            provider: result.provider ?? null,
            provider_message_id: result.providerMessageId ?? null,
            duration_ms: result.durationMs ?? null,
            sender: result.sender ?? null,
            // The producer already stored one for `generic`; do not blank it when a worker
            // that predates the field reports back without one.
            ...(result.subject ? { subject: result.subject } : {}),
            // Provider attempts, not BullMQ attempts — the worker reports what it actually tried.
            attempts: { increment: 1 },
          },
        })
      : await tx.notificationOutbox.updateMany({
          where: { message_id: result.messageId },
          data: { attempts: { increment: 1 } },
        });

    const current = await tx.notificationOutbox.findUnique({
      where: { message_id: result.messageId },
      select: { attempts: true },
    });

    // `attempt_no` is the OUTBOX's counter, deliberately not `result.attemptNo`.
    //
    // The worker reports its BullMQ attempt, which restarts at 1 for every fresh job — so
    // after an operator retry it reports 1 again, collides with the original run's first
    // attempt on the unique key, and `skipDuplicates` silently drops the row. The retry
    // would then deliver successfully and leave no trace of having done so. The outbox
    // counter is monotonic across retries, so it orders the whole history correctly and
    // cannot collide. `result.attemptNo` still earns its place on the wire: it is what makes
    // the results jobId unique per attempt, which is what lets interim reports through.
    //
    // `skipDuplicates` stays as the backstop for a redelivered result landing on a number
    // that already exists.
    await tx.notificationAttempt.createMany({
      data: [
        {
          message_id: result.messageId,
          attempt_no: current?.attempts ?? 1,
          outcome: result.outcome,
          provider: result.provider ?? null,
          provider_message_id: result.providerMessageId ?? null,
          duration_ms: result.durationMs ?? null,
          error_code: result.error?.code.slice(0, 120) ?? null,
          error_message: result.error?.message.slice(0, 1_000) ?? null,
          error_permanent: result.error?.permanent ?? null,
        },
      ],
      skipDuplicates: true,
    });

    return [updated, current] as const;
  });

  if (count === 0 && !row) {
    logger.warn({ message_id: result.messageId }, 'notify results: no outbox row for result');
  }

  // Interim reports are not outcomes. Metering one would bill a tenant for an attempt that
  // is about to be retried — the dedupe key would collapse it, but relying on that to undo
  // a call we should not have made is the wrong way round.
  if (isFinal) meter(result);

  if (result.outcome === 'FAILED' && isFinal) {
    logger.warn(
      {
        message_id: result.messageId,
        request_id: result.requestId,
        type: result.type,
        code: result.error?.code,
        permanent: result.error?.permanent,
      },
      'notify results: delivery failed',
    );
  }
}

export function startNotifyResultsWorker(): void {
  if (!env.NOTIFY_QUEUE || worker) return;
  const connection = createWorkerRedis();
  if (!connection) return;

  worker = new Worker<NotificationResult>(
    QUEUES.results,
    async (job) => {
      // Parsed here rather than trusted: this is the one place a worker running an older or
      // newer contract reaches the backend, and `parseResult` checks `v` first and separately
      // so a version skew fails loudly instead of writing a half-understood row.
      await applyResult(parseResult(job.data));
    },
    { connection, concurrency: 8, lockDuration: 30_000 },
  );

  worker.on('failed', (job, err) =>
    logger.warn({ err, message_id: job?.data?.messageId }, 'notify results: apply failed'),
  );
  logger.info({ queue: QUEUES.results }, 'Notify results worker started');
}

export async function stopNotifyResultsWorker(): Promise<void> {
  await worker?.close().catch(() => undefined);
  worker = null;
}
