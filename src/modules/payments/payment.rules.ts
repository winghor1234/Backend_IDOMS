import type { PaymentStatus } from '@/generated/prisma/client';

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
