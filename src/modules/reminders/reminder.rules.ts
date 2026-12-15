import type { MessageChannel, ObligationStatus, ReminderChannel } from '@/generated/prisma/client';
import { isoDate } from '@/common/utils/date-only';
import { type RuleSetting, TEMPLATES, type TemplateCode } from '@/modules/reminders/reminder-settings.rules';

/** Obligations that still get reminders: the notice is out and money is owed. */
export const REMINDABLE: readonly ObligationStatus[] = ['NOTIFIED', 'COLLECTING', 'ESCALATED'];

/** Used when a business has no section 6 yet (its 30-day point is then skipped). */
export const DEFAULT_NOTIFY_DAYS = 15;
export const DEFAULT_CHANNELS: readonly ReminderChannel[] = ['EMAIL', 'APP'];

/** Reminders go out from 08:00 Lao time (UTC+7) = 01:00 UTC. */
const SEND_FROM_UTC_HOUR = 1;
export const isSendingTime = (now: Date): boolean => now.getUTCHours() >= SEND_FROM_UTC_HOUR;

/**
 * The reminder points for one business: the department's active rules, with the lead times cut
 * to the business's section-6 "ແຈ້ງເຕືອນລ່ວງໜ້າ" (`notify_days = 15` drops the 30-day point).
 */
export function pointsFor(rules: readonly RuleSetting[], notifyDays: number | undefined): number[] {
  const lead = notifyDays ?? DEFAULT_NOTIFY_DAYS;
  return rules.filter((r) => r.is_active && r.offset_days <= lead).map((r) => r.offset_days);
}

/** Whole days from `today` to `due` (negative when late). Both are UTC midnights. */
export function daysUntil(due: Date, today: Date): number {
  return Math.round((due.getTime() - today.getTime()) / 86_400_000);
}

/**
 * The reminder point that applies today: the LAST one already reached. A scheduler that was
 * down for a while sends only the latest point instead of a burst of stale ones (E7), and
 * each point is sent once (the unique key does the rest). Null = too early for any.
 */
export function currentOffset(daysToDue: number, offsets: number[]): number | null {
  const reached = offsets.filter((o) => daysToDue <= o);
  return reached.length ? Math.min(...reached) : null;
}

/** Channels from section 6's `notify_channels`, keeping only the ones a reminder can use. */
export function channelsFrom(raw: unknown): ReminderChannel[] {
  const ok: ReminderChannel[] = ['EMAIL', 'SMS', 'WHATSAPP', 'APP'];
  const list = Array.isArray(raw) ? raw.filter((c): c is ReminderChannel => ok.includes(c as ReminderChannel)) : [];
  return list.length ? list : [...DEFAULT_CHANNELS];
}

/**
 * Who hears at one point: SMS / email only when both the department's rule and the business
 * allow it; WhatsApp and the staff's in-app note follow the business's section 6 alone.
 */
export function channelsAt(business: readonly ReminderChannel[], rule: readonly MessageChannel[]): ReminderChannel[] {
  return business.filter((c) => c === 'WHATSAPP' || c === 'APP' || (rule as readonly string[]).includes(c));
}

const kip = (n: bigint) => `${Number(n).toLocaleString('en-US')} ₭`;
const dmy = (d: Date) => isoDate(d).split('-').reverse().join('/');

export interface ReminderMessage {
  subject: string;
  text: string;
  /** Short line for SMS / WhatsApp / in-app. */
  short: string;
}

const fill = (text: string, values: Record<string, string>) =>
  text.replace(/\{(\w+)\}/g, (all, key: string) => values[key] ?? all);

/** The reminder in the rule's wording (Lao — the department writes to Lao companies). */
export function buildMessage(
  o: { code: string; company: string; type: string; balance: bigint; due: Date; daysToDue: number },
  template: TemplateCode,
): ReminderMessage {
  const when =
    o.daysToDue > 0
      ? `ເຫຼືອ ${o.daysToDue} ມື້`
      : o.daysToDue === 0
        ? 'ຄົບກຳນົດມື້ນີ້'
        : `ເກີນກຳນົດ ${-o.daysToDue} ມື້`;
  const values = { company: o.company, code: o.code, type: o.type, amount: kip(o.balance), due: dmy(o.due), when };
  const t = TEMPLATES[template];
  const short = fill(t.short, values);
  const text = [
    `ຮຽນ ${o.company},`,
    '',
    short,
    `ປະເພດພັນທະ: ${o.type}`,
    '',
    'ຖ້າຊຳລະແລ້ວ ກະລຸນາແຈ້ງຫຼັກຖານໃຫ້ເຈົ້າໜ້າທີ່.',
    '',
    'ກົມກວດກາສິ່ງແວດລ້ອມ',
  ].join('\n');
  return { subject: fill(t.subject, values), text, short };
}

/** Minimal HTML for the email body: the text, escaped, line by line. */
export function toHtml(text: string): string {
  const esc = text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return `<div style="font-family:sans-serif;font-size:15px;line-height:1.6">${esc.replace(/\n/g, '<br>')}</div>`;
}
