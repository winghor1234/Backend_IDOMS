import type { MessageChannel, MessageStatus } from '@/generated/prisma/client';
import { isoDate } from '@/common/utils/date-only';

/* ການແຈ້ງເຕືອນ (design `Ntf`) — pure rules: wording, SMS length, addresses, retries, send window. */

/** The variables a template may use (the design's "ແຊກຕົວແປ" chips). */
export const VARIABLES = ['{ຊື່ທຸລະກິດ}', '{ຜູ້ຕິດຕໍ່}', '{ເລກພັນທະ}', '{ຍອດເງິນ}', '{ວັນຄົບກຳນົດ}', '{ເຫຼືອ}'] as const;

export interface FillValues {
  company: string;
  contact?: string | null;
  /** Obligation code, or the licence number for a licence reminder. */
  ref?: string | null;
  amount?: bigint | null;
  due?: Date | null;
  /** Whole days to the due date (negative = late); null = no date. */
  daysToDue?: number | null;
}

export const kip = (n: bigint): string => `${Number(n).toLocaleString('en-US')} ₭`;
export const dmy = (d: Date): string => isoDate(d).split('-').reverse().join('/');

/** "{ເຫຼືອ}": days left, or how late. */
export function daysLeftLabel(days: number): string {
  if (days > 0) return `${days} ມື້`;
  if (days === 0) return 'ມື້ນີ້';
  return `ເກີນ ${-days} ມື້`;
}

/** Replace the variables with the recipient's facts ("—" when a fact is missing). */
export function fillTemplate(text: string, v: FillValues): string {
  const values: Record<(typeof VARIABLES)[number], string> = {
    '{ຊື່ທຸລະກິດ}': v.company,
    '{ຜູ້ຕິດຕໍ່}': v.contact?.trim() || v.company,
    '{ເລກພັນທະ}': v.ref ?? '—',
    '{ຍອດເງິນ}': v.amount != null ? kip(v.amount) : '—',
    '{ວັນຄົບກຳນົດ}': v.due ? dmy(v.due) : '—',
    '{ເຫຼືອ}': v.daysToDue != null ? daysLeftLabel(v.daysToDue) : '—',
  };
  return VARIABLES.reduce((t, key) => t.split(key).join(values[key]), text);
}

/** SMS parts: Lao text is UCS-2 — 70 characters fit one SMS, longer ones split into 67-character parts. */
export function smsParts(text: string): number {
  const n = [...text].length;
  if (n === 0) return 0;
  return n <= 70 ? 1 : Math.ceil(n / 67);
}

const PHONE_RE = /^\+?[0-9][0-9 ]{6,18}$/;
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/** Why an address cannot be used on a channel (null = fine). */
export function addressProblem(channel: MessageChannel, address: string): 'NO_ADDRESS' | 'BAD_ADDRESS' | null {
  const a = address.trim();
  if (!a) return 'NO_ADDRESS';
  const ok = channel === 'SMS' ? PHONE_RE.test(a) : EMAIL_RE.test(a);
  return ok ? null : 'BAD_ADDRESS';
}

/** Which channel an address belongs to ("ເບີໂທ ຫຼືອີເມວໃໝ່"). */
export const channelOfAddress = (address: string): MessageChannel | null =>
  EMAIL_RE.test(address.trim()) ? 'EMAIL' : PHONE_RE.test(address.trim()) ? 'SMS' : null;

/** Errors a retry cannot fix by itself — the message fails at once and waits for a person. */
export const PERMANENT_ERRORS = ['NO_ADDRESS', 'BAD_ADDRESS', 'NO_PROVIDER', 'CHANNEL_OFF'] as const;
export type PermanentError = (typeof PERMANENT_ERRORS)[number];
export const isPermanent = (code: string): code is PermanentError => (PERMANENT_ERRORS as readonly string[]).includes(code);

/** Automatic tries before a message lands in the failed queue (the design: "ພະຍາຍາມ 3 ຄັ້ງ"). */
export const MAX_AUTO_TRIES = 3;
/** Wait after the 1st and 2nd failed try (the design's 08:00, 08:05, 08:20). */
const BACKOFF_MIN = [5, 15] as const;

/** After a failed try: when to try again, or null = give up (FAILED). `tries` counts since the last manual retry. */
export function nextRetryAt(tries: number, now: Date): Date | null {
  if (tries >= MAX_AUTO_TRIES) return null;
  const wait = tries <= 1 ? BACKOFF_MIN[0] : BACKOFF_MIN[1];
  return new Date(now.getTime() + wait * 60_000);
}

/** History tabs → statuses. "ລໍຖ້າ" covers the queue and the one being sent. */
export const TAB_STATUSES = {
  sent: ['SENT'],
  pending: ['QUEUED', 'SENDING'],
  failed: ['FAILED'],
  scheduled: ['SCHEDULED'],
  cancelled: ['CANCELLED'],
} as const satisfies Record<string, readonly MessageStatus[]>;
export type MessageTab = keyof typeof TAB_STATUSES;
export const MESSAGE_TABS = Object.keys(TAB_STATUSES) as [MessageTab, ...MessageTab[]];

export const tabOf = (status: MessageStatus): MessageTab =>
  (Object.keys(TAB_STATUSES) as MessageTab[]).find((t) => (TAB_STATUSES[t] as readonly string[]).includes(status))!;

// ─── Lao time (UTC+7, no daylight saving) ────────────────────────────────────

const LAO_OFFSET_MS = 7 * 3_600_000;
const DAY_MS = 86_400_000;

/** Lao midnight of `now`'s Lao day, as a UTC instant. */
export const laoDayStart = (now: Date): Date =>
  new Date(Math.floor((now.getTime() + LAO_OFFSET_MS) / DAY_MS) * DAY_MS - LAO_OFFSET_MS);

/** The Lao hour of `now` (0–23). */
export const laoHour = (now: Date): number => new Date(now.getTime() + LAO_OFFSET_MS).getUTCHours();

/** The Lao calendar day / clock time of an instant: `YYYY-MM-DD`, `HH:mm`. */
export const laoDateOf = (d: Date): string => new Date(d.getTime() + LAO_OFFSET_MS).toISOString().slice(0, 10);
export const laoTimeOf = (d: Date): string => new Date(d.getTime() + LAO_OFFSET_MS).toISOString().slice(11, 16);

/** `YYYY-MM-DD` + `HH:mm` in Lao time → the UTC instant. */
export const laoInstant = (date: string, time: string): Date => new Date(new Date(`${date}T${time}:00.000Z`).getTime() - LAO_OFFSET_MS);

/** History date filter → [from, to) in UTC. "next" = scheduled for later. */
export const DATE_FILTERS = ['today', '7', '30', 'next'] as const;
export type DateFilter = (typeof DATE_FILTERS)[number];
export function dateRange(filter: DateFilter, now: Date): { from?: Date; to?: Date } {
  const today = laoDayStart(now);
  if (filter === 'next') return { from: now };
  const days = filter === 'today' ? 1 : Number(filter);
  return { from: new Date(today.getTime() - (days - 1) * DAY_MS), to: new Date(today.getTime() + DAY_MS) };
}

// ─── SMS send window ─────────────────────────────────────────────────────────

export const SMS_WINDOWS = ['08-17', '07-19', 'ALL'] as const;
export type SmsWindow = (typeof SMS_WINDOWS)[number];
/** Lao hours [from, to) of each limited window. */
const WINDOW_HOURS: Record<Exclude<SmsWindow, 'ALL'>, readonly [number, number]> = { '08-17': [8, 17], '07-19': [7, 19] };

/** When an SMS may go: now, or the next opening of the window (Lao hours, end exclusive). */
export function windowOpenAt(window: SmsWindow, now: Date): Date {
  if (window === 'ALL') return now;
  const [from, to] = WINDOW_HOURS[window];
  const hour = laoHour(now);
  if (hour >= from && hour < to) return now;
  const day = laoDayStart(now);
  const opening = new Date(day.getTime() + from * 3_600_000);
  return hour < from ? opening : new Date(opening.getTime() + DAY_MS);
}

/** "ຊື່ຜູ້ສົ່ງ (Sender ID)": up to 11 Latin letters / digits. */
export const SENDER_ID_RE = /^[A-Za-z0-9][A-Za-z0-9 -]{0,10}$/;

// ─── Recipient ───────────────────────────────────────────────────────────────

export interface ContactSource {
  name: string;
  phone: string | null;
  email: string | null;
  /** The primary contact first. */
  contacts: { full_name: string; phone: string | null; email: string | null }[];
}

/** Messages go to the primary contact ("ຜູ້ຕິດຕໍ່ຫຼັກ"), else the company's own phone / email. */
export function recipientOf(c: ContactSource, channel: MessageChannel): { contact_name: string | null; address: string } {
  const p = c.contacts[0];
  const address = channel === 'SMS' ? p?.phone || c.phone : p?.email || c.email;
  return { contact_name: p?.full_name ?? null, address: address?.trim() ?? '' };
}

// ─── Templates ───────────────────────────────────────────────────────────────

/** A template can go by SMS; with an email subject it can go by email too. */
export const templateChannels = (subject: string | null): MessageChannel[] => (subject?.trim() ? ['SMS', 'EMAIL'] : ['SMS']);

/** The design's sample recipient, for previews and "ສົ່ງທົດສອບຫາຂ້ອຍ". */
export const sampleValues = (today: Date): FillValues => ({
  company: 'ບໍລິສັດ ແສງດາວ ຈຳກັດ',
  contact: 'ທ້າວ ບຸນມີ',
  ref: 'OB-2612-014',
  amount: 48_500_000n,
  due: new Date(today.getTime() + 12 * DAY_MS),
  daysToDue: 12,
});

/** Rule form: days + before / after ↔ the stored signed offset. */
export const offsetOf = (days: number, direction: 'BEFORE' | 'AFTER'): number => (direction === 'BEFORE' ? days : -days);
export const directionOf = (offset: number): 'BEFORE' | 'AFTER' => (offset >= 0 ? 'BEFORE' : 'AFTER');
