import { randomUUID } from 'node:crypto';
import { env } from '@/config/env';
import { logger } from '@/config/logger';
import { getRequestId } from '@/common/utils/requestContext';
import { prisma } from '@/infra/prisma/client';
import type { Prisma } from '@/generated/prisma/client';
import { enqueueEnvelope } from './notify.queue';
import {
  CONTRACT_VERSION,
  QUEUES,
  laneFor,
  seal,
  type EmailPayload,
  type NotificationEnvelope,
  type NotifyChannel,
  type NotifyLocale,
  type NotifyPayload,
} from './contract/notify.contract';
import { getSealKey } from '@/infra/notify/seal-key';

/**
 * Publish a notification: one durable row, then a best-effort nudge.
 *
 * ─────────────────────────────────────────────────────────────────────────────────────
 * THE GOVERNING RULE
 *
 *   The outbox row is the promise. Everything after it — the enqueue, the worker, the
 *   provider — is delivery machinery that may fail, retry, or be redeployed mid-flight,
 *   and none of that can lose the message, because the row survives all of it.
 *
 *   So the enqueue below is allowed to fail silently and the row is NOT. If you ever find
 *   yourself making the enqueue throw, the design has been inverted.
 * ─────────────────────────────────────────────────────────────────────────────────────
 *
 * TWO CALLING MODES, and the difference matters:
 *
 *   publishNotification(input)             — writes and commits its own row, then enqueues
 *                                            immediately. Still the right choice for a send
 *                                            with no surrounding transaction to join — every
 *                                            WhatsApp send, and a mail wrapper below whose
 *                                            caller didn't pass it a `tx`.
 *
 *   publishNotification(input, { tx })     — writes the row inside the caller's transaction
 *                                            and does NOT enqueue. The message becomes real
 *                                            at the same instant as the thing that caused
 *                                            it — roll the transaction back and no email
 *                                            was ever promised. The relay publishes it
 *                                            within one sweep.
 *
 * Both are durable. The `tx` form additionally makes "the invite row exists but the email
 * does not" impossible.
 */

export { getSealKey, resetSealKey } from '@/infra/notify/seal-key';

export interface PublishInput {
  channel: NotifyChannel;
  payload: NotifyPayload;
  /** Who to bill. Null is meaningful — unattributed mail is deliberately not metered. */
  organizationId?: bigint | null;
  userId?: bigint | null;
  /** Resolved by the caller: resolution reads Prisma, which the workers cannot. */
  locale: NotifyLocale;
  timeZone?: string | null;
  /** Defaults to now. Set it to schedule a send without introducing a second scheduler. */
  availableAt?: Date;
}

export interface PublishResult {
  messageId: string;
  /** False means the relay will pick it up — NOT that anything was lost. */
  enqueued: boolean;
}

/**
 * Project the recipient out of the payload, in the clear, before it is sealed.
 *
 * This is the one field the send history cannot do without and cannot recover later: the
 * address exists nowhere else on the row, and once the payload is sealed nothing that
 * reads the table holds the key. It is also the one projection that is clearly safe — the
 * model docblock's rule is that a reset URL is a credential and must stay inside the seal;
 * an email address is an identifier, and the row already carries `user_id` next to it.
 *
 * Some payloads (`generic`) take either a string or an array, so the count travels too
 * rather than a first address quietly implying there was only one.
 */
function projectRecipient(payload: NotifyPayload): { recipient: string; recipient_count: number } {
  const to = payload.to;
  return Array.isArray(to)
    ? { recipient: to[0] ?? '', recipient_count: to.length }
    : { recipient: to, recipient_count: 1 };
}

function laneForInput(input: PublishInput) {
  return input.channel === 'WHATSAPP'
    ? QUEUES.whatsapp
    : laneFor((input.payload as EmailPayload).type);
}

function toEnvelope(input: PublishInput, messageId: string, requestId: string | null): NotificationEnvelope {
  return {
    v: CONTRACT_VERSION,
    messageId,
    requestId,
    channel: input.channel,
    type: input.payload.type,
    occurredAt: new Date().toISOString(),
    organizationId: input.organizationId?.toString() ?? null,
    userId: input.userId?.toString() ?? null,
    locale: input.locale,
    timeZone: input.timeZone ?? null,
    sealed: seal(input.payload, getSealKey()),
  };
}

export async function publishNotification(
  input: PublishInput,
  options: { tx?: Prisma.TransactionClient } = {},
): Promise<PublishResult> {
  const messageId = randomUUID();
  // Read here rather than in the worker: AsyncLocalStorage only exists on this side of the
  // queue, and this one field is what makes an action traceable across three services.
  const requestId = getRequestId() ?? null;
  const envelope = toEnvelope(input, messageId, requestId);

  const { recipient, recipient_count } = projectRecipient(input.payload);

  const db = options.tx ?? prisma;
  await db.notificationOutbox.create({
    data: {
      message_id: messageId,
      channel: input.channel,
      type: input.payload.type,
      // Ciphertext. The clear fields above are everything the outbox browser and the relay
      // need, so nothing that reads this table ever needs the key.
      payload: envelope.sealed,
      status: 'PENDING',
      organization_id: input.organizationId ?? null,
      user_id: input.userId ?? null,
      request_id: requestId,
      recipient,
      recipient_count,
      // Known here only for `generic`, which carries its own. Every other template composes
      // its subject worker-side from the locale bundle, so the worker reports it back.
      subject: input.payload.type === 'generic' ? input.payload.subject : null,
      // Both are columns, both are on the envelope, and until now neither was written —
      // so every row read `en`/null regardless of what the reader actually got.
      locale: input.locale,
      time_zone: input.timeZone ?? null,
      available_at: input.availableAt ?? new Date(),
    },
  });

  // Inside someone's transaction the row is not visible to anyone yet — enqueuing now would
  // race the worker against a COMMIT that may never happen, and a worker that won that race
  // would send an email for a business change that was rolled back. The relay publishes it
  // after commit instead.
  if (options.tx) return { messageId, enqueued: false };

  const enqueued = await enqueueEnvelope(laneForInput(input), envelope);
  if (enqueued) {
    await prisma.notificationOutbox
      .update({
        where: { message_id: messageId },
        data: { status: 'PUBLISHED', published_at: new Date() },
      })
      // A failure here leaves the row PENDING and the job already queued. The relay will
      // publish it again, BullMQ collapses it onto the same jobId, and the worker's dedupe
      // key covers the rest — three independent reasons a duplicate cannot escape.
      .catch((err: unknown) => logger.warn({ err, message_id: messageId }, 'notify: could not mark published'));
  }

  return { messageId, enqueued };
}
