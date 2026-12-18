import type { ObligationStatus, ReportKind } from '@/generated/prisma/client';

/**
 * Obligations a report counts: the notice is out (money is owed) or it is settled.
 * Drafts, reviews and returned / cancelled ones never asked anybody for money.
 */
export const REPORTED: readonly ObligationStatus[] = ['NOTIFIED', 'COLLECTING', 'ESCALATED', 'OBJECTION', 'VERIFYING', 'CLOSED'];

/** History actions that mean "this obligation was chased" (ທວງແລ້ວ). */
export const CHASE_ACTIONS = ['COLLECT', 'REQUEST_ESCALATION', 'ESCALATE'];

export const COMPLIANCE = ['OK', 'PARTIAL', 'NON', 'WAIT'] as const;
export type Compliance = (typeof COMPLIANCE)[number];

/** More than this many days late = "ທວງຂັ້ນສູງ" in the overdue report. */
export const ESCALATE_AFTER_DAYS = 14;
/** Excel exports can be downloaded again for this long. */
export const EXPORT_KEEP_DAYS = 30;

const DAY = 86_400_000;

/** A year, or one quarter of it, as date-only bounds (UTC midnight, `to` inclusive). */
export function rangeOf(year: number, quarter?: number): { from: Date; to: Date } {
  const first = quarter ? (quarter - 1) * 3 : 0;
  const months = quarter ? 3 : 12;
  return { from: new Date(Date.UTC(year, first, 1)), to: new Date(Date.UTC(year, first + months, 0)) };
}

/** Compliance = the newest sent audit verdict of the year; no sent audit = "ລໍຖ້າປະເມີນ". */
export const complianceOf = (audit?: { verdict: Exclude<Compliance, 'WAIT'> | null; score: number | null }): { compliance: Compliance; score: number | null } =>
  audit?.verdict ? { compliance: audit.verdict, score: audit.score } : { compliance: 'WAIT', score: null };

export interface ObligationLine {
  status: ObligationStatus;
  amount: bigint;
  paid_total: bigint;
  balance: bigint;
  due_date: Date;
  chased: number;
}

/** What one business adds up to in the chosen period. */
export interface Metrics {
  billed: bigint;
  /** Verified money on its obligations (ໄດ້ຮັບແລ້ວ). */
  paid: bigint;
  /** Recorded, waiting for finance (ລໍຖ້າຢືນຢັນ). */
  pending: bigint;
  /** Still owed, not with finance (ຍັງຄ້າງ). */
  owed: bigint;
  chased: number;
  /** Open balance past its due date. */
  overdue: bigint;
  overdue_days: number;
  /** Payments made in the period: verified / waiting. */
  verified: bigint;
  verifying: bigint;
  banks: Map<string, number>;
  sent: number;
  failed: number;
  channels: Set<string>;
}

export const emptyMetrics = (): Metrics => ({
  billed: 0n,
  paid: 0n,
  pending: 0n,
  owed: 0n,
  chased: 0,
  overdue: 0n,
  overdue_days: 0,
  verified: 0n,
  verifying: 0n,
  banks: new Map(),
  sent: 0,
  failed: 0,
  channels: new Set(),
});

export function addObligation(m: Metrics, o: ObligationLine, today: Date): void {
  const open = o.balance > 0n ? o.balance : 0n;
  m.billed += o.amount;
  m.paid += o.paid_total;
  if (o.status === 'VERIFYING') m.pending += open;
  else if (o.status !== 'CLOSED') m.owed += open;
  m.chased += o.chased;
  if (o.status !== 'CLOSED' && open > 0n && o.due_date < today) {
    m.overdue += open;
    m.overdue_days = Math.max(m.overdue_days, Math.floor((today.getTime() - o.due_date.getTime()) / DAY));
  }
}

export function addPayment(m: Metrics, p: { status: string; amount: bigint; bank: string | null }): void {
  if (p.status === 'VERIFIED') m.verified += p.amount;
  else if (p.status === 'PENDING_VERIFY' || p.status === 'NEED_EVIDENCE') m.verifying += p.amount;
  else return;
  if (p.bank) m.banks.set(p.bank, (m.banks.get(p.bank) ?? 0) + 1);
}

/** Sent or failed messages count; waiting / cancelled ones were never tried. */
export function addMessage(m: Metrics, msg: { status: string; channel: string }): void {
  if (msg.status !== 'SENT' && msg.status !== 'FAILED') return;
  m.sent++;
  if (msg.status === 'FAILED') m.failed++;
  m.channels.add(msg.channel);
}

export const mainBank = (banks: Map<string, number>): string | null =>
  [...banks].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? null;

export const percent = (part: bigint | number, whole: bigint | number): number =>
  Number(whole) > 0 ? Math.round((Number(part) / Number(whole)) * 100) : 0;

export const escalated = (days: number): boolean => days > ESCALATE_AFTER_DAYS;

/** The rows a report lists: only businesses with late money in the overdue report. */
export const rowsFor = <T extends { overdue: string }>(kind: ReportKind, rows: T[]): T[] =>
  kind === 'OVERDUE' ? rows.filter((r) => BigInt(r.overdue) > 0n) : rows;

export const isExpired = (createdAt: Date, now: Date): boolean => now.getTime() - createdAt.getTime() > EXPORT_KEEP_DAYS * DAY;
