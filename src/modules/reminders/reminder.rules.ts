import type { ObligationStatus, ReminderChannel } from '@/generated/prisma/client';
import { isoDate } from '@/common/utils/date-only';

/** Lead times the schedule may choose from (section 5 "ແຈ້ງເຕືອນລ່ວງໜ້າ"). */
export const BEFORE_DAYS = [30, 15, 7] as const;
/** After the lead times: on the due date, and one day late (ANALYSIS §9.4). */
export const ON_DUE = 0;
export const ONE_DAY_LATE = -1;

/** Obligations that still get reminders: the notice is out and money is owed. */
export const REMINDABLE: readonly ObligationStatus[] = ['NOTIFIED', 'COLLECTING', 'ESCALATED'];

/** Used when a project has no section 5 yet. */
export const DEFAULT_NOTIFY_DAYS = 15;
export const DEFAULT_CHANNELS: readonly ReminderChannel[] = ['EMAIL', 'APP'];

/**
 * The reminder points for a schedule: every lead time up to the one chosen, the due date,
 * and one day late. `notify_days = 15` → [15, 7, 0, -1].
 */
export function offsetsFor(notifyDays: number | undefined): number[] {
  const lead = notifyDays ?? DEFAULT_NOTIFY_DAYS;
  return [...BEFORE_DAYS.filter((d) => d <= lead), ON_DUE, ONE_DAY_LATE];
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

/** Channels from section 5's `notify_channels`, keeping only the ones a reminder can use. */
export function channelsFrom(raw: unknown): ReminderChannel[] {
  const ok: ReminderChannel[] = ['EMAIL', 'SMS', 'WHATSAPP', 'APP'];
  const list = Array.isArray(raw) ? raw.filter((c): c is ReminderChannel => ok.includes(c as ReminderChannel)) : [];
  return list.length ? list : [...DEFAULT_CHANNELS];
}

const kip = (n: bigint) => `${Number(n).toLocaleString('en-US')} ₭`;
const dmy = (d: Date) => isoDate(d).split('-').reverse().join('/');

export interface ReminderMessage {
  subject: string;
  text: string;
  /** Short line for SMS / WhatsApp / in-app. */
  short: string;
}

/** The reminder text (Lao — the department writes to Lao companies). */
export function buildMessage(o: {
  code: string;
  company: string;
  type: string;
  balance: bigint;
  due: Date;
  daysToDue: number;
}): ReminderMessage {
  const when =
    o.daysToDue > 0
      ? `ເຫຼືອ ${o.daysToDue} ມື້ ກ່ອນຄົບກຳນົດ`
      : o.daysToDue === 0
        ? 'ຄົບກຳນົດມື້ນີ້'
        : `ເກີນກຳນົດ ${-o.daysToDue} ມື້`;
  const subject = `ແຈ້ງເຕືອນພັນທະ ${o.code} — ຄົບກຳນົດ ${dmy(o.due)}`;
  const short = `${o.company}: ພັນທະ ${o.code} ຍອດຄ້າງ ${kip(o.balance)} ຄົບກຳນົດ ${dmy(o.due)} (${when})`;
  const text = [
    `ຮຽນ ${o.company},`,
    '',
    `ພັນທະ ${o.code} (${o.type}) ຍອດຄ້າງຊຳລະ ${kip(o.balance)}`,
    `ວັນຄົບກຳນົດ ${dmy(o.due)} — ${when}.`,
    '',
    'ກະລຸນາຊຳລະຕາມກຳນົດ. ຖ້າຊຳລະແລ້ວ ກະລຸນາແຈ້ງຫຼັກຖານໃຫ້ເຈົ້າໜ້າທີ່.',
    '',
    'ກົມກວດກາສິ່ງແວດລ້ອມ',
  ].join('\n');
  return { subject, text, short };
}

/** Minimal HTML for the email body: the text, escaped, line by line. */
export function toHtml(text: string): string {
  const esc = text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return `<div style="font-family:sans-serif;font-size:15px;line-height:1.6">${esc.replace(/\n/g, '<br>')}</div>`;
}
