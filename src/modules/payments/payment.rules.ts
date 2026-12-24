import type { Frequency, PaymentStatus, ProjectStatus } from '@/generated/prisma/client';
import { CYCLE_MONTHS } from '@/modules/obligations/obligation.rules';

/* ການເງິນ (design `Fin`) — pure rules behind the overview, the list and the history. */

const DAY = 86_400_000;

/** `YYYY-MM` of a date (UTC). */
export const monthKey = (d: Date): string => d.toISOString().slice(0, 7);

/** The last `n` months ending with the month of `today`, oldest first (`YYYY-MM`). */
export function lastMonths(today: Date, n: number): string[] {
  return Array.from({ length: n }, (_, i) => {
    const d = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - (n - 1 - i), 1));
    return monthKey(d);
  });
}

/** First instant of `YYYY-MM` and of the month after it — a `[from, to)` range. */
export function monthRange(month: string): { from: Date; to: Date } {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return { from: new Date(Date.UTC(y, m - 1, 1)), to: new Date(Date.UTC(y, m, 1)) };
}

export interface MonthBar {
  month: string;
  /** Verified in that month (by `verified_at`). */
  received: bigint;
  /** Still waiting for finance, recorded in that month. */
  pending: bigint;
}

/** "ການເກັບເງິນລາຍເດືອນ": every month of the window, empty ones included. */
export function monthBars(
  months: string[],
  rows: { amount: bigint; status: PaymentStatus; created_at: Date; verified_at: Date | null }[],
): MonthBar[] {
  const bars = new Map(months.map((m) => [m, { month: m, received: 0n, pending: 0n }]));
  for (const r of rows) {
    if (r.status === 'VERIFIED' && r.verified_at) {
      const bar = bars.get(monthKey(r.verified_at));
      if (bar) bar.received += r.amount;
    } else if (r.status === 'PENDING_VERIFY') {
      const bar = bars.get(monthKey(r.created_at));
      if (bar) bar.pending += r.amount;
    }
  }
  return [...bars.values()];
}

export const AGING_BUCKETS = ['NOT_DUE', 'D1_30', 'D31_90', 'D90_PLUS'] as const;
export type AgingBucket = (typeof AGING_BUCKETS)[number];

/** "ອາຍຸຍອດຄ້າງ": how late an open balance is, by its due date. */
export function agingBucketOf(dueDate: Date, today: Date): AgingBucket {
  const late = Math.floor((today.getTime() - dueDate.getTime()) / DAY);
  if (late <= 0) return 'NOT_DUE';
  if (late <= 30) return 'D1_30';
  if (late <= 90) return 'D31_90';
  return 'D90_PLUS';
}

export function aging(rows: { balance: bigint; due_date: Date }[], today: Date): Record<AgingBucket, bigint> {
  const out = Object.fromEntries(AGING_BUCKETS.map((b) => [b, 0n])) as Record<AgingBucket, bigint>;
  for (const r of rows) out[agingBucketOf(r.due_date, today)] += r.balance;
  return out;
}

/** Statuses a payment's history shows; `RECORDED` = the first save. */
export type PaymentEvent = 'RECORDED' | PaymentStatus;

/** One audit row of a payment → what happened (null = an update that did not move the status). */
export function eventOf(action: string, changes: unknown): PaymentEvent | null {
  if (action === 'CREATE') return 'RECORDED';
  if (!Array.isArray(changes)) return null;
  const status = changes.find((c): c is { field: string; to: unknown } => c?.field === 'status');
  return typeof status?.to === 'string' ? (status.to as PaymentStatus) : null;
}

/** The reason kept with a "send back" (need evidence / reject) audit row. */
export function reasonOf(changes: unknown): string | null {
  if (!Array.isArray(changes)) return null;
  const r = changes.find((c): c is { field: string; to: unknown } => c?.field === 'reject_reason');
  return typeof r?.to === 'string' ? r.to : null;
}

export const PAYMENT_STATUS_LO: Record<PaymentStatus, string> = {
  PENDING_VERIFY: 'ລໍຖ້າຢືນຢັນ',
  NEED_EVIDENCE: 'ຂໍຫຼັກຖານເພີ່ມ',
  VERIFIED: 'ຢືນຢັນແລ້ວ',
  REJECTED: 'ປະຕິເສດ',
};

export const CHANNEL_LO: Record<string, string> = {
  BANK_TRANSFER: 'ໂອນທະນາຄານ',
  CASH: 'ເງິນສົດ / ເຊັກ',
  TAXRIS: 'TaxRIS',
  OTHER: 'ອື່ນໆ',
};

/* ຈ່າຍລ່ວງໜ້າ (design `Fin` record, "ຈຳນວນງວດທີ່ຊຳລະ") */

/** Months a business may pay at once besides "this cycle only" (registration section 5 `plan_months`). */
export const PREPAY_MONTHS = [6, 12] as const;
export type PrepayMonths = (typeof PREPAY_MONTHS)[number];

/** What decides whether an obligation can be prepaid ahead: its project's registration schedule. */
export interface PrepaySchedule {
  frequency: Frequency;
  amount: bigint;
  last_generated_to: Date | null;
  end_date: Date | null;
  project: { status: ProjectStatus };
}

/** Whole calendar months from `start` to `end` (1 Dec – 31 Dec = 1). */
const monthsSpanned = (start: Date, end: Date): number =>
  (end.getUTCFullYear() - start.getUTCFullYear()) * 12 + end.getUTCMonth() - start.getUTCMonth() + 1;

/** Cycles AFTER the current one that `months` buys (6 months monthly = 5); null when the cycle does not divide it. */
export function extraCycles(months: number, frequency: Frequency): number | null {
  const per = CYCLE_MONTHS[frequency];
  if (frequency === 'ONE_TIME' || months % per !== 0 || months / per < 2) return null;
  return months / per - 1;
}

/**
 * The prepayment choices of an obligation. Only the schedule's LATEST cycle can be prepaid (the
 * next cycles must not exist yet), on an ACTIVE project with an amount; the obligation must span one
 * whole cycle of the schedule (else "6 months" would not be 6), and every cycle bought must start
 * before the schedule ends.
 */
export function prepayOptions(period: { start: Date; end: Date }, s: PrepaySchedule | null): PrepayMonths[] {
  if (!s || s.project.status !== 'ACTIVE' || s.amount <= 0n) return [];
  if (s.last_generated_to?.getTime() !== period.end.getTime()) return [];
  if (monthsSpanned(period.start, period.end) !== CYCLE_MONTHS[s.frequency]) return [];
  const periodEnd = period.end;
  return PREPAY_MONTHS.filter((m) => {
    const extra = extraCycles(m, s.frequency);
    if (!extra) return false;
    const lastStart = new Date(
      Date.UTC(periodEnd.getUTCFullYear(), periodEnd.getUTCMonth() + 1 + (extra - 1) * CYCLE_MONTHS[s.frequency], 1),
    );
    return !s.end_date || lastStart <= s.end_date;
  });
}

/* ຄ່າເລີ່ມຕົ້ນຂອງຟອມບັນທຶກ = ສ່ວນ 5 ຂອງການຂຶ້ນທະບຽນ */

const TERM_CHANNELS = ['BANK_TRANSFER', 'TAXRIS', 'CASH'] as const;
const TERM_BANKS = ['BCEL', 'LDB', 'ST_BANK', 'JDB'] as const;
const oneOf = <T extends string>(list: readonly T[], v: unknown): T | null =>
  list.includes(v as T) ? (v as T) : null;

/** How the business said it pays (section 5), read from the schedule's `calc_params`. */
export interface PayTerms {
  channel: (typeof TERM_CHANNELS)[number] | null;
  bank: (typeof TERM_BANKS)[number] | null;
  /** "ຮອບຊຳລະ" 1 / 6 / 12. */
  plan_months: number | null;
}

/**
 * Section 5 of a schedule. Older rows saved only `pay_method` (CASH / ONLINE): cash stays cash,
 * online with a bank is a bank transfer.
 */
export function payTermsOf(raw: unknown): PayTerms {
  const p = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const bank = oneOf(TERM_BANKS, p.bank);
  const legacy = p.pay_method === 'CASH' ? 'CASH' : bank ? 'BANK_TRANSFER' : null;
  const channel = oneOf(TERM_CHANNELS, p.pay_channel) ?? legacy;
  return {
    channel,
    bank: channel === 'BANK_TRANSFER' ? bank : null,
    plan_months: typeof p.plan_months === 'number' ? p.plan_months : null,
  };
}
