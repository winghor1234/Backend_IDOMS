import type { OutboundMessage } from '@/generated/prisma/client';
import { logger } from '@/config/logger';
import { type ChannelService, channelService, type ChannelSettings, SendError } from '@/modules/messaging/channel.service';
import { type MessageRepository, messageRepository } from '@/modules/messaging/message.repository';
import { isPermanent, laoDayStart, nextRetryAt, windowOpenAt } from '@/modules/messaging/messaging.rules';

const BATCH = 100;
/** A SENDING row older than this was left by a dispatcher that died mid-send. */
const STUCK_MS = 10 * 60_000;
const DAY_MS = 86_400_000;

export interface DispatchResult {
  sent: number;
  failed: number;
  retrying: number;
  deferred: number;
}

type Outcome = keyof DispatchResult;

/**
 * Sends what is due in the queue. Every replica may run it: each message is claimed QUEUED →
 * SENDING by compare-and-swap before it is sent, so nothing goes out twice.
 */
export class MessageDispatcher {
  private running = false;

  constructor(
    private readonly repo: MessageRepository = messageRepository,
    private readonly channels: Pick<ChannelService, 'settings' | 'deliver'> = channelService,
  ) {}

  async run(now: Date = new Date()): Promise<DispatchResult> {
    const result: DispatchResult = { sent: 0, failed: 0, retrying: 0, deferred: 0 };
    if (this.running) return result;
    this.running = true;
    try {
      await this.repo.promoteScheduled(now);
      await this.repo.requeueStuck(new Date(now.getTime() - STUCK_MS));
      const settings = new Map<string, ChannelSettings>();
      for (const { id } of await this.repo.dueIds(now, BATCH)) {
        if (!(await this.repo.moveIf(id, ['QUEUED'], { status: 'SENDING' }))) continue;
        const m = await this.repo.findById(id);
        if (!m) continue;
        const key = m.organization_id.toString();
        const s = settings.get(key) ?? (await this.channels.settings(m.organization_id));
        settings.set(key, s);
        result[await this.sendOne(m, s, now)]++;
      }
    } finally {
      this.running = false;
    }
    if (result.sent || result.failed) logger.info(result, 'notifications dispatched');
    return result;
  }

  /** Start a run without waiting ("ສົ່ງທັນທີ" should not wait for the next tick). */
  kick(): void {
    this.run().catch((err) => logger.error({ err }, 'notification dispatch failed'));
  }

  private async sendOne(m: OutboundMessage, s: ChannelSettings, now: Date): Promise<Outcome> {
    if (m.channel === 'SMS' && s.sms.enabled) {
      const later = await this.smsHoldUntil(m.organization_id, s, now);
      if (later) {
        await this.repo.moveIf(m.id, ['SENDING'], { status: 'QUEUED', next_attempt_at: later });
        return 'deferred';
      }
    }
    const attempts = m.attempts + 1;
    try {
      await this.channels.deliver(m, s);
      await this.repo.moveIf(m.id, ['SENDING'], { status: 'SENT', sent_at: new Date(), attempts, error_code: null, error: null, next_attempt_at: null });
      await this.repo.addAttempt(m.id, true);
      return 'sent';
    } catch (err) {
      const code = err instanceof SendError ? err.code : 'SEND_ERROR';
      const error = err instanceof Error ? err.message.slice(0, 450) : 'Send failed';
      await this.repo.addAttempt(m.id, false, code, error);
      const retryAt = isPermanent(code) ? null : nextRetryAt(attempts - m.retry_base, new Date());
      await this.repo.moveIf(m.id, ['SENDING'], {
        status: retryAt ? 'QUEUED' : 'FAILED',
        next_attempt_at: retryAt,
        attempts,
        error_code: code,
        error,
      });
      return retryAt ? 'retrying' : 'failed';
    }
  }

  /** Outside the SMS window, or over today's limit: when the SMS may go instead (null = now). */
  private async smsHoldUntil(organizationId: bigint, s: ChannelSettings, now: Date): Promise<Date | null> {
    const open = windowOpenAt(s.sms.window, now);
    if (open > now) return open;
    const sentToday = await this.repo.smsSentSince(organizationId, laoDayStart(now));
    if (sentToday < s.sms.daily_limit) return null;
    return windowOpenAt(s.sms.window, new Date(laoDayStart(now).getTime() + DAY_MS));
  }
}

export const messageDispatcher = new MessageDispatcher();
