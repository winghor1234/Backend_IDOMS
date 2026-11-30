import type { NotificationAttempt, NotificationOutbox } from '@/generated/prisma/client';
import { ConflictError, NotFoundError } from '@/common/errors';
import { logger } from '@/config/logger';
import { paginate, type Paginated } from '@/common/utils/pagination';
import { AUDIT_ENTITY } from '@/common/audit/audit-entities';
import { recordAudit } from '@/common/audit/audit-recorder';
import { AuditAction, AuditSeverity } from '@/generated/prisma/client';
import {
  emailPayloadSchema,
  sealedSchema,
  unseal,
  whatsappPayloadSchema,
  type NotifyPayload,
} from '@/infra/notify/contract/notify.contract';
import { getSealKey } from '@/infra/notify/seal-key';
import { discardQueuedJob } from '@/infra/notify/notify.queue';
import {
  type NotifyHistoryRepository,
  notifyHistoryRepository,
} from '@/modules/notify-history/notify-history.repository';
import { redactPayload } from '@/modules/notify-history/notify-history.redact';
import type {
  ListNotifyHistoryQuery,
  NotifyHistoryStatsQuery,
} from '@/modules/notify-history/notify-history.schema';
import type {
  NotifyAttemptView,
  NotifyHistoryDetail,
  NotifyHistoryItem,
  NotifyHistoryStats,
  NotifyMessageContent,
} from '@/modules/notify-history/notify-history.types';

type Labels = { orgs: Map<string, string>; users: Map<string, string> };

function toItem(row: NotificationOutbox, labels: Labels): NotifyHistoryItem {
  return {
    message_id: row.message_id,
    channel: row.channel,
    type: row.type,
    status: row.status,
    recipient: row.recipient,
    recipient_count: row.recipient_count,
    sender: row.sender,
    subject: row.subject,
    organization_id: row.organization_id,
    organization_name: row.organization_id
      ? (labels.orgs.get(row.organization_id.toString()) ?? null)
      : null,
    user_id: row.user_id,
    user_email: row.user_id ? (labels.users.get(row.user_id.toString()) ?? null) : null,
    request_id: row.request_id,
    locale: row.locale,
    time_zone: row.time_zone,
    attempts: row.attempts,
    last_error: row.last_error,
    last_error_permanent: row.last_error_permanent,
    provider: row.provider,
    provider_message_id: row.provider_message_id,
    duration_ms: row.duration_ms,
    payload_purged_at: row.payload_purged_at?.toISOString() ?? null,
    available_at: row.available_at.toISOString(),
    published_at: row.published_at?.toISOString() ?? null,
    sent_at: row.sent_at?.toISOString() ?? null,
    completed_at: row.completed_at?.toISOString() ?? null,
    created_at: row.created_at.toISOString(),
  };
}

function toAttemptView(row: NotificationAttempt): NotifyAttemptView {
  return {
    attempt_no: row.attempt_no,
    outcome: row.outcome,
    provider: row.provider,
    provider_message_id: row.provider_message_id,
    duration_ms: row.duration_ms,
    error_code: row.error_code,
    error_message: row.error_message,
    error_permanent: row.error_permanent,
    created_at: row.created_at.toISOString(),
  };
}

/**
 * The send history: an authenticated, paginated, searchable read over `notification_outbox`.
 *
 * Complements `hankha-notify-console` rather than replacing it. That service talks to
 * Postgres and Redis directly, precisely so it still works when THIS server is the thing
 * that is broken — which is also why it has no auth, no paging and no tenant scoping. This
 * is the everyday support view; that stays the incident tool.
 */
export class NotifyHistoryService {
  constructor(private readonly repo: NotifyHistoryRepository = notifyHistoryRepository) {}

  private async labelsFor(rows: NotificationOutbox[]): Promise<Labels> {
    const orgIds = [...new Set(rows.map((r) => r.organization_id).filter((v) => v !== null))];
    const userIds = [...new Set(rows.map((r) => r.user_id).filter((v) => v !== null))];
    return this.repo.labelsFor(orgIds, userIds);
  }

  async list(params: ListNotifyHistoryQuery): Promise<Paginated<NotifyHistoryItem>> {
    const [rows, total] = await Promise.all([this.repo.list(params), this.repo.count(params)]);
    const labels = await this.labelsFor(rows);
    return paginate(
      rows.map((row) => toItem(row, labels)),
      total,
      params,
    );
  }

  async stats(params: NotifyHistoryStatsQuery): Promise<NotifyHistoryStats> {
    const { byStatus, byChannel } = await this.repo.stats(params);
    return {
      total: byStatus.reduce((sum, row) => sum + row.count, 0),
      by_status: Object.fromEntries(byStatus.map((row) => [row.status, row.count])),
      by_channel: Object.fromEntries(byChannel.map((row) => [row.channel, row.count])),
    };
  }

  async detail(messageId: string): Promise<NotifyHistoryDetail> {
    const row = await this.requireRow(messageId);
    const [labels, attempts] = await Promise.all([
      this.labelsFor([row]),
      this.repo.listAttempts(messageId),
    ]);
    return { ...toItem(row, labels), attempts_timeline: attempts.map(toAttemptView) };
  }

  /**
   * Open one message's payload and return only what may be shown.
   *
   * The key is held here and nowhere downstream: `redactPayload` runs before the value
   * leaves this method, so no caller can ever receive the reset URL — not the controller,
   * not a future internal consumer that forgets to filter.
   */
  async content(messageId: string): Promise<NotifyMessageContent> {
    const row = await this.requireRow(messageId);

    const base = {
      message_id: row.message_id,
      channel: row.channel,
      type: row.type,
      redacted: true as const,
      payload_purged: row.payload_purged_at !== null,
    };

    // Purged by the retention sweep, or a row written before the payload existed. Reported
    // as an empty content set rather than an error: the metadata is genuine and still
    // answers most of what was asked.
    if (row.payload === null || row.payload_purged_at !== null) {
      return { ...base, fields: {}, omitted: [] };
    }

    const sealed = sealedSchema.safeParse(row.payload);
    if (!sealed.success) {
      logger.warn({ message_id: messageId }, 'notify history: payload is not a sealed blob');
      return { ...base, fields: {}, omitted: [] };
    }

    let payload: NotifyPayload;
    try {
      const plaintext = unseal(sealed.data, getSealKey());
      const schema = row.channel === 'EMAIL' ? emailPayloadSchema : whatsappPayloadSchema;
      const parsed = schema.safeParse(plaintext);
      if (!parsed.success) {
        logger.warn({ message_id: messageId }, 'notify history: payload does not match its schema');
        return { ...base, fields: {}, omitted: [] };
      }
      payload = parsed.data;
    } catch (error) {
      // A wrong NOTIFY_PAYLOAD_KEY or a tampered row. Not a 500: the history page should
      // still render the message it could not open, with its content section empty.
      logger.warn({ err: error, message_id: messageId }, 'notify history: could not open payload');
      return { ...base, fields: {}, omitted: [] };
    }

    return { ...base, ...redactPayload(payload) };
  }

  /**
   * Re-arm a failed message. FAILED only, which is what makes it safe: a SENT row replayed
   * would deliver the same message twice, and the worker's dedupe key is not a defence
   * against that — it EXPIRES, so "it will be caught" is only true for a day.
   *
   * Does not enqueue. The relay's PENDING sweep is the designed publish path, and a second
   * one here would be a second thing to keep correct.
   */
  async retry(messageId: string): Promise<NotifyHistoryDetail> {
    const row = await this.requireRow(messageId);

    if (row.status !== 'FAILED') {
      throw new ConflictError(
        `Only failed messages can be retried — this one is ${row.status}.`,
      );
    }
    // Nothing left to send: the sweep removed the ciphertext and it cannot be rebuilt.
    if (row.payload_purged_at !== null || row.payload === null) {
      throw new ConflictError(
        'This message is too old to retry — its content was removed by the retention sweep.',
      );
    }

    // BEFORE the row is re-armed, and this ordering is the whole thing working.
    //
    // BullMQ keeps the failed job under `messageId` as its job id for a day, and `add()`
    // against an existing id is silently ignored — so the relay would claim the row, mark it
    // PUBLISHED and enqueue nothing. Clearing it first means the relay's next sweep creates a
    // real job. Doing it after would leave a window where the relay sweeps into the dead end.
    //
    // A failure to reach Redis is not fatal: the row still goes PENDING, and the relay's
    // stuck sweeper keeps re-arming it, so the retry lands once Redis is back.
    const discarded = await discardQueuedJob(messageId);

    const count = await this.repo.retry(messageId);
    if (count === 0) {
      throw new ConflictError('This message is no longer failed — someone may have retried it already.');
    }

    // `discarded: false` on a message that failed within the last day is the signature of
    // the stale-job trap not being cleared — worth seeing in the log if retry ever no-ops again.
    logger.info(
      { message_id: messageId, type: row.type, discarded },
      'notify history: message re-armed for retry',
    );

    recordAudit({
      action: AuditAction.UPDATE,
      entityType: AUDIT_ENTITY.NOTIFICATION_MESSAGE,
      entityId: row.id,
      entityLabel: `${row.type} → ${row.recipient ?? 'unknown'}`,
      severity: AuditSeverity.NOTICE,
      organizationId: row.organization_id,
      summaryKey: 'audit.notifyHistory.retried',
      summaryParams: { type: row.type, message_id: messageId },
      changes: [{ field: 'status', from: 'FAILED', to: 'PENDING' }],
    });

    return this.detail(messageId);
  }

  private async requireRow(messageId: string): Promise<NotificationOutbox> {
    const row = await this.repo.findByMessageId(messageId);
    if (!row) throw new NotFoundError('Message not found');
    return row;
  }
}

export const notifyHistoryService = new NotifyHistoryService();
