import type { Frequency, ObjectionType, ObligationStatus } from '@/generated/prisma/client';

/**
 * The six stages of the prototype pipeline (ຂັ້ນຕອນຂອງພັນທະ). Each status sits in one stage;
 * CANCELLED sits in none (it only shows under "all").
 *   0 ສ້າງພັນທະ  1 ກວດກາ  2 ແຈ້ງ ແລະຕິດຕາມ  3 ທວງ  4 ກວດການຊຳລະ  5 ປິດພັນທະ
 */
export const STAGE_STATUSES: readonly (readonly ObligationStatus[])[] = [
  ['DRAFT', 'RETURNED'],
  ['REVIEW'],
  ['NOTIFIED'],
  ['COLLECTING', 'ESCALATED', 'OBJECTION'],
  ['VERIFYING'],
  ['CLOSED'],
];

export function stageOf(status: ObligationStatus): number | null {
  const i = STAGE_STATUSES.findIndex((s) => s.includes(status));
  return i < 0 ? null : i;
}

/** Amount, due date, type and period may change only before the notice goes out. */
export const EDITABLE: readonly ObligationStatus[] = ['DRAFT', 'RETURNED'];
export const SUBMITTABLE: readonly ObligationStatus[] = ['DRAFT', 'RETURNED'];
export const CANCELLABLE: readonly ObligationStatus[] = ['DRAFT', 'RETURNED'];
/** "ບັນທຶກການຊຳລະ" — a payment can be recorded once the notice is out (→ VERIFYING). */
export const PAYABLE: readonly ObligationStatus[] = ['NOTIFIED', 'COLLECTING', 'ESCALATED'];
/** "ຂໍທວງຂັ້ນສູງ" — only an obligation already being followed up can be escalated. */
export const ESCALATABLE: readonly ObligationStatus[] = ['COLLECTING'];
/** "ບັນທຶກຄຳຄັດຄ້ານ / ຂໍຜ່ອນຜັນ" — once the notice is out and money is still owed. */
export const OBJECTABLE: readonly ObligationStatus[] = ['NOTIFIED', 'COLLECTING', 'ESCALATED'];
/** "ຕິດຕາມ ແລະທວງ": notified and still unpaid — the tracking team's daily chase list. */
export const TRACKED: readonly ObligationStatus[] = ['NOTIFIED', 'COLLECTING', 'ESCALATED'];
/** Statuses still owing money — used for "overdue". */
export const OPEN: readonly ObligationStatus[] = ['NOTIFIED', 'COLLECTING', 'ESCALATED', 'OBJECTION', 'VERIFYING'];

export const isEditable = (s: ObligationStatus): boolean => EDITABLE.includes(s);

/**
 * Why "ບັນທຶກການຕິດຕາມ" is refused (null = allowed): only on the chase list (`TRACKED`), and the
 * next follow-up, when set, may not lie in the past. Dates are `@db.Date` UTC midnights.
 */
export function followUpBlock(status: ObligationStatus, nextFollowUp: Date | undefined, today: Date): 'status' | 'past_date' | null {
  if (!TRACKED.includes(status)) return 'status';
  if (nextFollowUp && nextFollowUp < today) return 'past_date';
  return null;
}

/** Past its due date and not yet settled. */
export function isOverdue(status: ObligationStatus, dueDate: Date, today = new Date()): boolean {
  const day = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()));
  return OPEN.includes(status) && dueDate < day;
}

/** Months in one collection cycle (section 5 "ຮອບວຽນການເກັບ"). ONE_TIME never repeats. */
export const CYCLE_MONTHS: Record<Frequency, number> = { MONTHLY: 1, QUARTERLY: 3, YEARLY: 12, ONE_TIME: 1 };

export interface Cycle {
  start: Date;
  end: Date;
  due: Date;
}

/**
 * The cycle starting on `start` (the 1st of a month): its last day, and its due date —
 * `dueDay` of the month after it ends, clamped to that month's length.
 */
export function cycleFrom(start: Date, frequency: Frequency, dueDay: number): Cycle {
  const y = start.getUTCFullYear();
  const after = start.getUTCMonth() + CYCLE_MONTHS[frequency];
  const lastOfDueMonth = new Date(Date.UTC(y, after + 1, 0)).getUTCDate();
  return {
    start,
    end: new Date(Date.UTC(y, after, 0)),
    due: new Date(Date.UTC(y, after, Math.min(Math.max(dueDay, 1), lastOfDueMonth))),
  };
}

/** The calendar month / quarter / year that `today` falls in. */
export function currentCycle(today: Date, frequency: Frequency, dueDay: number): Cycle {
  const months = CYCLE_MONTHS[frequency];
  const firstMonth = Math.floor(today.getUTCMonth() / months) * months;
  return cycleFrom(new Date(Date.UTC(today.getUTCFullYear(), firstMonth, 1)), frequency, dueDay);
}

/** The day after a cycle ends = the next cycle's start. */
export const dayAfter = (d: Date): Date => new Date(d.getTime() + 86_400_000);

/** Section 7 holds the amount PER MONTH; a cycle owes it once per month it spans. */
export const cycleAmount = (perMonth: bigint, frequency: Frequency): bigint =>
  perMonth * BigInt(CYCLE_MONTHS[frequency]);

/** `2026-11-30` → `2611` (the OB-YYMM-NNNN period key). */
export const periodKeyOf = (d: Date): string =>
  `${String(d.getUTCFullYear()).slice(2)}${String(d.getUTCMonth() + 1).padStart(2, '0')}`;

/**
 * ຄຳຮ້ອງເລື່ອນ / ຜ່ອນຜັນ (design `Per`): requests that only move the due date — ຂໍຕໍ່ເວລາ,
 * ຂໍຜ່ອນຜັນ (pay in parts, the last one on the new date) and ຂໍເລື່ອນຊຳລະ.
 */
export const EXTENSION_TYPES = ['EXTENSION', 'INSTALLMENT', 'DEFERRAL'] as const satisfies readonly ObjectionType[];
export const isExtensionType = (t: ObjectionType): boolean => (EXTENSION_TYPES as readonly ObjectionType[]).includes(t);
/** How many parts ຂໍຜ່ອນຜັນ may split into. */
export const INSTALLMENT_PARTS = [2, 3, 4, 6] as const;

/** Why the new due date of an extension request is refused (null = fine): it must come after the current one. */
export function newDueProblem(newDue: Date, currentDue: Date): string | null {
  return newDue > currentDue ? null : 'The new due date must be after the current due date';
}

/** What an approved objection takes off: a waiver the whole balance, an extension nothing, otherwise the request (capped). */
export function objectionTakeOff(type: ObjectionType, requested: bigint | null, balance: bigint): bigint {
  if (type === 'WAIVER') return balance;
  if (isExtensionType(type)) return 0n;
  const asked = requested ?? 0n;
  return asked > balance ? balance : asked;
}
