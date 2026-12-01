import type { DeliveryStatus, ReminderChannel } from '@/generated/prisma/client';
import { env } from '@/config/env';
import { logger } from '@/config/logger';
import { NotFoundError } from '@/common/errors';
import { getMailProvider } from '@/infra/mail';
import { sendGeneric } from '@/infra/notify/notify.email';
import { sendWhatsAppText } from '@/infra/notify/notify.whatsapp';
import { notifyUsers } from '@/modules/notifications/notification.service';
import {
  type ReminderCandidate,
  type ReminderRepository,
  reminderRepository,
} from '@/modules/reminders/reminder.repository';
import {
  buildMessage,
  channelsFrom,
  currentOffset,
  daysUntil,
  offsetsFor,
  REMINDABLE,
  type ReminderMessage,
  toHtml,
} from '@/modules/reminders/reminder.rules';

/** The in-app "recipient" — every staff member who handles obligations in the org. */
const STAFF = 'staff';
/** Logged (SKIPPED) when a channel has nobody to send to, so the gap is visible. */
const NOBODY = '-';

export interface ReminderRunResult {
  checked: number;
  sent: number;
  skipped: number;
  failed: number;
}

export interface ReminderView {
  id: bigint;
  offset_days: number;
  channel: string;
  recipient: string;
  status: string;
  error: string | null;
  sent_at: string | null;
  created_at: string;
}

const todayUtc = (now: Date) => new Date(`${now.toISOString().slice(0, 10)}T00:00:00.000Z`);

interface Settings {
  notify_days?: number;
  notify_channels?: unknown;
}

/**
 * Obligation reminders (ANALYSIS §9.4 / §14): before the due date at the section-5 lead
 * times (30 / 15 / 7), on the due date, and one day late — to the company's contacts through
 * the section-5 channels, plus an in-app note to the tracking staff.
 *
 * Idempotent and safe to run anywhere, any number of times: each (obligation, point, channel,
 * recipient) is CLAIMED by inserting its `ObligationReminder` row under a unique key before
 * anything is sent, so a re-run or a second replica sends nothing twice.
 *
 * Delivery: EMAIL through the mail stack (the outbox when NOTIFY_QUEUE is on, the configured
 * provider inline otherwise); WHATSAPP needs the notify queue; SMS has no provider yet
 * (ANALYSIS §14 "[?]"), so it is logged SKIPPED rather than silently dropped.
 */
export class ReminderService {
  constructor(private readonly repo: ReminderRepository = reminderRepository) {}

  async run(opts: { now?: Date; obligationId?: bigint } = {}): Promise<ReminderRunResult> {
    const today = todayUtc(opts.now ?? new Date());
    const rows = await this.repo.candidates(REMINDABLE, opts.obligationId);
    const result: ReminderRunResult = { checked: rows.length, sent: 0, skipped: 0, failed: 0 };
    const staffCache = new Map<string, bigint[]>();

    for (const o of rows) {
      const settings = ((o.schedule?.calc_params ?? o.project.schedules[0]?.calc_params) ?? {}) as Settings;
      const days = daysUntil(o.due_date, today);
      if (days < 0 && !o.overdue_at) await this.repo.markOverdue(o.id, new Date());
      const offset = currentOffset(days, offsetsFor(settings.notify_days));
      if (offset === null) continue;

      const msg = buildMessage({
        code: o.code,
        company: o.project.company.name,
        type: o.obligation_type.name,
        balance: o.balance,
        due: o.due_date,
        daysToDue: days,
      });
      for (const channel of channelsFrom(settings.notify_channels)) {
        for (const to of this.recipients(o, channel)) {
          const claimed = await this.repo.claim({
            organization_id: o.organization_id,
            obligation_id: o.id,
            offset_days: offset,
            channel,
            recipient: to,
            status: 'QUEUED',
          });
          if (!claimed) continue; // already handled for this point
          const { status, error } = await this.deliver(o, channel, to, msg, staffCache);
          await this.repo.finish(claimed.id, status, error);
          if (status === 'SENT') result.sent++;
          else if (status === 'FAILED') result.failed++;
          else result.skipped++;
        }
      }
    }
    if (result.sent || result.failed) logger.info(result, 'obligation reminders');
    return result;
  }

  /** Who a channel goes to: the contacts' addresses (deduplicated), or NOBODY to log the gap. */
  private recipients(o: ReminderCandidate, channel: ReminderChannel): string[] {
    if (channel === 'APP') return [STAFF];
    const c = o.project.company;
    const pick = (vals: (string | null | undefined)[]) => {
      const list = [...new Set(vals.map((v) => v?.trim()).filter((v): v is string => !!v))];
      return list.length ? list : [NOBODY];
    };
    if (channel === 'EMAIL') return pick([...c.contacts.map((x) => x.email), c.contacts.length ? null : c.email]);
    if (channel === 'WHATSAPP') return pick(c.contacts.map((x) => x.whatsapp ?? x.phone));
    return pick([...c.contacts.map((x) => x.phone), c.contacts.length ? null : c.phone]);
  }

  private async deliver(
    o: ReminderCandidate,
    channel: ReminderChannel,
    to: string,
    msg: ReminderMessage,
    staffCache: Map<string, bigint[]>,
  ): Promise<{ status: DeliveryStatus; error?: string }> {
    if (to === NOBODY) return { status: 'SKIPPED', error: `No ${channel.toLowerCase()} contact for this company` };
    try {
      switch (channel) {
        case 'EMAIL':
          if (env.NOTIFY_QUEUE) {
            await sendGeneric({ to, subject: msg.subject, html: toHtml(msg.text), text: msg.text, organizationId: o.organization_id });
          } else {
            await getMailProvider().send({ to, subject: msg.subject, html: toHtml(msg.text), text: msg.text });
          }
          return { status: 'SENT' };
        case 'WHATSAPP':
          if (!env.NOTIFY_QUEUE) return { status: 'SKIPPED', error: 'WhatsApp needs NOTIFY_QUEUE=true' };
          await sendWhatsAppText({ to, text: msg.short, organizationId: o.organization_id });
          return { status: 'SENT' };
        case 'SMS':
          return { status: 'SKIPPED', error: 'No SMS provider is configured yet' };
        case 'APP': {
          const key = o.organization_id.toString();
          const staff = staffCache.get(key) ?? (await this.repo.staffIds(o.organization_id));
          staffCache.set(key, staff);
          if (!staff.length) return { status: 'SKIPPED', error: 'No staff with obligations.manage' };
          notifyUsers(
            staff.map((userId) => ({
              organizationId: o.organization_id,
              userId,
              type: 'obligation.reminder',
              title: msg.subject,
              body: msg.short,
              link: `/obligations/${o.id}`,
            })),
          );
          return { status: 'SENT' };
        }
      }
    } catch (err) {
      logger.warn({ err, obligation: o.code, channel }, 'reminder delivery failed');
      return { status: 'FAILED', error: err instanceof Error ? err.message.slice(0, 300) : 'Send failed' };
    }
  }

  async listFor(organizationId: bigint, obligationId: bigint): Promise<{ items: ReminderView[] }> {
    if (!(await this.repo.findObligation(organizationId, obligationId))) throw new NotFoundError('Obligation not found');
    const rows = await this.repo.listFor(organizationId, obligationId);
    return {
      items: rows.map((r) => ({
        id: r.id,
        offset_days: r.offset_days,
        channel: r.channel,
        recipient: r.recipient,
        status: r.status,
        error: r.error,
        sent_at: r.sent_at?.toISOString() ?? null,
        created_at: r.created_at.toISOString(),
      })),
    };
  }

  /** "ກວດການແຈ້ງເຕືອນດຽວນີ້" for one obligation (same rules — nothing is sent twice). */
  async runFor(organizationId: bigint, obligationId: bigint): Promise<ReminderRunResult> {
    if (!(await this.repo.findObligation(organizationId, obligationId))) throw new NotFoundError('Obligation not found');
    return this.run({ obligationId });
  }
}

export const reminderService = new ReminderService();
