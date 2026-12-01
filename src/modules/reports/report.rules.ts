import type { ObligationStatus } from '@/generated/prisma/client';

/**
 * Obligations the collection report counts: the notice is out (money is owed) or it is settled.
 * Drafts, reviews and returned / cancelled ones never asked anybody for money.
 */
export const REPORTED: readonly ObligationStatus[] = ['NOTIFIED', 'COLLECTING', 'ESCALATED', 'OBJECTION', 'VERIFYING', 'CLOSED'];

/** Key for "province not set". */
export const NO_KEY = '-';

export interface Line {
  status: ObligationStatus;
  amount: bigint;
  paid_total: bigint;
  balance: bigint;
}

export interface Split {
  total: bigint;
  /** Verified money (ໄດ້ຮັບແລ້ວ). */
  paid: bigint;
  /** Recorded, waiting for finance (ລໍຖ້າຢືນຢັນ). */
  pending: bigint;
  /** Still owed, not yet with finance (ຍັງຄ້າງ). */
  outstanding: bigint;
}

/** One obligation's share of each bar segment (prototype: closed / verifying / the rest). */
export function split(o: Line): Split {
  const owed = o.balance > 0n ? o.balance : 0n;
  return {
    total: o.amount,
    paid: o.paid_total,
    pending: o.status === 'VERIFYING' ? owed : 0n,
    outstanding: o.status === 'VERIFYING' || o.status === 'CLOSED' ? 0n : owed,
  };
}

export const emptySplit = (): Split => ({ total: 0n, paid: 0n, pending: 0n, outstanding: 0n });

export function add(into: Split, s: Split): void {
  into.total += s.total;
  into.paid += s.paid;
  into.pending += s.pending;
  into.outstanding += s.outstanding;
}

export const moneyOf = (s: Split) => ({
  total: s.total.toString(),
  paid: s.paid.toString(),
  pending: s.pending.toString(),
  outstanding: s.outstanding.toString(),
});

/** Chased (ທວງແລ້ວ): being chased now, or ever was (history). */
export const isChased = (status: ObligationStatus, inHistory: boolean): boolean =>
  inHistory || status === 'COLLECTING' || status === 'ESCALATED';

/** Groups biggest first, with "other" / "not set" at the end (prototype `ks` sort). */
export function sortGroups<T extends { key: string; total: bigint }>(groups: T[]): T[] {
  const last = (k: string) => (k === 'OTHER' || k === NO_KEY ? 1 : 0);
  return [...groups].sort((a, b) => last(a.key) - last(b.key) || (b.total > a.total ? 1 : b.total < a.total ? -1 : 0));
}
