import type { MessageChannel } from '@/generated/prisma/client';
import { logger } from '@/config/logger';
import { isoDate, todayUtc } from '@/common/utils/date-only';
import { type ChannelService, channelService } from '@/modules/messaging/channel.service';
import { buildMessage, type MessageDraft } from '@/modules/messaging/message.factory';
import { type MessageDispatcher, messageDispatcher } from '@/modules/messaging/message.dispatcher';
import { type MessageRepository, messageRepository } from '@/modules/messaging/message.repository';
import { type ReminderRepository, reminderRepository } from '@/modules/messaging/reminder.repository';
import {
  businessChannels,
  channelsAt,
  currentPoint,
  daysUntil,
  isRunTime,
  pointsFor,
  REMINDABLE,
} from '@/modules/messaging/reminder.rules';
import { type ActiveRule, type TemplateRepository, templateRepository } from '@/modules/messaging/template.repository';

const DAY_MS = 86_400_000;
/** A licence that expired longer ago than this gets no more reminders. */
const LICENSE_LOOKBACK_DAYS = 30;

interface SectionSix {
  notify_days?: number;
  notify_channels?: unknown;
}

interface Target {
  organization_id: bigint;
  company: MessageDraft['company'];
  /** Section 6 of the business (`calc_params`). */
  settings: SectionSix;
  due: Date;
  ref: string;
  amount?: bigint;
  obligation_id?: bigint;
  /** Dedupe prefix: the event row + its date (a moved due date earns fresh reminders). */
  key: string;
}

export interface RuleRunResult {
  checked: number;
  created: number;
}

const byOrg = (rules: ActiveRule[]) => {
  const map = new Map<string, ActiveRule[]>();
  for (const r of rules) map.set(r.organization_id.toString(), [...(map.get(r.organization_id.toString()) ?? []), r]);
  return map;
};

/**
 * ກຳນົດການເຕືອນ: every day from 08:00 Lao time, each active rule queues its message for the
 * obligations / licences that reached its point. The dispatcher then sends them.
 */
export class ReminderGenerator {
  constructor(
    private readonly repo: ReminderRepository = reminderRepository,
    private readonly templates: Pick<TemplateRepository, 'activeRules'> = templateRepository,
    private readonly messages: MessageRepository = messageRepository,
    private readonly channels: Pick<ChannelService, 'enabledChannels'> = channelService,
    private readonly dispatcher: Pick<MessageDispatcher, 'kick'> = messageDispatcher,
  ) {}

  /** Scheduled runs start at 08:00; "ກວດດຽວນີ້" on one obligation runs at any hour. */
  async run(opts: { now?: Date; obligationId?: bigint } = {}): Promise<RuleRunResult> {
    const now = opts.now ?? new Date();
    const result: RuleRunResult = { checked: 0, created: 0 };
    if (!opts.obligationId && !isRunTime(now)) return result;
    const today = todayUtc(now);
    const enabled = new Map<string, MessageChannel[]>();

    const payRules = byOrg(await this.templates.activeRules('PAYMENT_DUE'));
    const payments = payRules.size
      ? await this.repo.paymentCandidates([...payRules.keys()].map(BigInt), REMINDABLE, opts.obligationId)
      : [];
    for (const o of payments) {
      if (o.due_date < today && !o.overdue_at) await this.repo.markOverdue(o.id, now);
      const target: Target = {
        organization_id: o.organization_id,
        company: o.project.company,
        settings: ((o.schedule?.calc_params ?? o.project.schedules[0]?.calc_params) ?? {}) as SectionSix,
        due: o.due_date,
        ref: o.code,
        amount: o.balance,
        obligation_id: o.id,
        key: `O:${o.id}:${isoDate(o.due_date)}`,
      };
      result.created += await this.remind(target, payRules.get(o.organization_id.toString()) ?? [], today, now, enabled);
    }
    result.checked += payments.length;

    if (!opts.obligationId) {
      const licRules = byOrg(await this.templates.activeRules('LICENSE_EXPIRY'));
      const lead = Math.max(0, ...[...licRules.values()].flat().map((r) => r.offset_days));
      const licenses = licRules.size
        ? await this.repo.licenseCandidates([...licRules.keys()].map(BigInt), new Date(today.getTime() + lead * DAY_MS))
        : [];
      for (const l of licenses) {
        if (!l.expiry_date || daysUntil(l.expiry_date, today) < -LICENSE_LOOKBACK_DAYS) continue;
        const target: Target = {
          organization_id: l.organization_id,
          company: l.project.company,
          settings: (l.project.schedules[0]?.calc_params ?? {}) as SectionSix,
          due: l.expiry_date,
          ref: l.number,
          key: `L:${l.id}:${isoDate(l.expiry_date)}`,
        };
        result.created += await this.remind(target, licRules.get(l.organization_id.toString()) ?? [], today, now, enabled, false);
      }
      result.checked += licenses.length;
    }

    if (result.created) {
      logger.info(result, 'reminder rules queued messages');
      this.dispatcher.kick();
    }
    return result;
  }

  /** Queue the message of the point reached today, once per channel. Returns how many were new. */
  private async remind(
    t: Target,
    rules: ActiveRule[],
    today: Date,
    now: Date,
    enabled: Map<string, MessageChannel[]>,
    capLead = true,
  ): Promise<number> {
    const days = daysUntil(t.due, today);
    const point = currentPoint(days, capLead ? pointsFor(rules, t.settings.notify_days) : rules);
    if (!point) return 0;
    const org = t.organization_id.toString();
    const on = enabled.get(org) ?? (await this.channels.enabledChannels(t.organization_id));
    enabled.set(org, on);
    let created = 0;
    for (const channel of channelsAt(point.channels, businessChannels(t.settings.notify_channels), on)) {
      const key = `${t.key}:${point.offset_days}:${channel}`;
      if (await this.messages.hasDedupe(t.organization_id, key)) continue;
      const [code] = await this.messages.codes(t.organization_id, 1, now);
      const draft: MessageDraft = {
        organization_id: t.organization_id,
        category: point.template.category,
        channel,
        source: 'RULE',
        company: t.company,
        subject: point.template.subject,
        body: point.template.body,
        facts: { ref: t.ref, amount: t.amount ?? null, due: t.due, daysToDue: days },
        scheduled_at: null,
        obligation_id: t.obligation_id ?? null,
        rule_id: point.id,
        template_id: point.template.id,
        dedupe_key: key,
      };
      if (await this.messages.insertOnce(buildMessage(draft, code!, now))) created++;
    }
    return created;
  }
}

export const reminderGenerator = new ReminderGenerator();
