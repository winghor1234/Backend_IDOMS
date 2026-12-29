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

/* ວັນເລີ່ມນັບງວດ (user 2026-12-28): a schedule counts its cycles either by the calendar (older
   schedules) or from an anchor day — the day the first obligation was approved, or a day staff chose. */

/** How the first obligation fixes the anchor: on its approval day, or on a chosen day. */
export const CYCLE_MODES = ['APPROVAL', 'CUSTOM'] as const;
export type CycleMode = (typeof CYCLE_MODES)[number];

/** The mode saved on the schedule (`calc_params.cycle_anchor`); null = calendar cycles. */
export function cycleModeOf(calcParams: unknown): CycleMode | null {
  const v = calcParams && typeof calcParams === 'object' ? (calcParams as Record<string, unknown>).cycle_anchor : null;
  return CYCLE_MODES.includes(v as CycleMode) ? (v as CycleMode) : null;
}

/** `anchor` + `months`, keeping the anchor's day (31 Jan + 1 → 28 Feb, + 2 → 31 Mar). */
export function addMonthsKeepDay(anchor: Date, months: number): Date {
  const y = anchor.getUTCFullYear();
  const m = anchor.getUTCMonth() + months;
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m, Math.min(anchor.getUTCDate(), last)));
}

/**
 * Cycle `n` (0 = the first) counted from `anchor`: 26 Dec → 26 Jan for a monthly one. It ends on the
 * day the next one starts, and that day is also its due date.
 */
export function anchoredCycle(anchor: Date, frequency: Frequency, n: number): Cycle {
  const months = CYCLE_MONTHS[frequency];
  const end = addMonthsKeepDay(anchor, (n + 1) * months);
  return { start: addMonthsKeepDay(anchor, n * months), end, due: end };
}

/** Index of the anchored cycle that `day` falls in (0 before the anchor). */
function anchoredIndex(anchor: Date, frequency: Frequency, day: Date): number {
  const months = CYCLE_MONTHS[frequency];
  const whole = (day.getUTCFullYear() - anchor.getUTCFullYear()) * 12 + day.getUTCMonth() - anchor.getUTCMonth();
  let n = Math.max(0, Math.floor(whole / months));
  while (n > 0 && addMonthsKeepDay(anchor, n * months) > day) n--;
  while (addMonthsKeepDay(anchor, (n + 1) * months) <= day) n++;
  return n;
}

/** How a schedule counts its cycles: `anchor` null = calendar month / quarter / year. */
export interface CycleRule {
  frequency: Frequency;
  anchor: Date | null;
  /** Calendar cycles only: the due day of the month after the cycle. */
  dueDay: number;
}

/** The cycle `day` falls in. */
export const cycleOn = (r: CycleRule, day: Date): Cycle =>
  r.anchor ? anchoredCycle(r.anchor, r.frequency, anchoredIndex(r.anchor, r.frequency, day)) : currentCycle(day, r.frequency, r.dueDay);

/** The cycle after the one that ended on `last` (the schedule's watermark). */
export const nextCycle = (r: CycleRule, last: Date): Cycle =>
  r.anchor ? cycleOn(r, last) : cycleFrom(dayAfter(last), r.frequency, r.dueDay);

/** The watermark that makes `cycle` the next one to create (anchored cycles end where the next starts). */
export const watermarkBefore = (r: CycleRule, cycle: Cycle): Date =>
  r.anchor ? cycle.start : new Date(cycle.start.getTime() - 86_400_000);

/** The period is exactly one cycle of the rule (prepayment counts whole cycles). */
export function isWholeCycle(r: CycleRule, period: { start: Date; end: Date }): boolean {
  const c = cycleOn(r, period.start);
  return c.start.getTime() === period.start.getTime() && c.end.getTime() === period.end.getTime();
}

/** When automatic cycles stop: the earliest of the business licence expiry and the project / schedule end. */
export function stopDateOf(...dates: (Date | null | undefined)[]): Date | null {
  const set = dates.filter((d): d is Date => d instanceof Date);
  return set.length ? new Date(Math.min(...set.map((d) => d.getTime()))) : null;
}

/** A cycle is created only when it starts before the stop date. */
export const startsBeforeStop = (start: Date, stop: Date | null): boolean => !stop || start < stop;

/** The latest expiry of the project's business licences (renewals add or extend one); null = none set. */
export function licenceExpiryOf(licences: readonly { type: string; expiry_date: Date | null }[]): Date | null {
  const dates = licences.filter((l) => l.type === 'BUSINESS_LICENSE' && l.expiry_date).map((l) => (l.expiry_date as Date).getTime());
  return dates.length ? new Date(Math.max(...dates)) : null;
}

/** The earliest start of the project's business licences — a chosen anchor may not lie before it. */
export function licenceStartOf(licences: readonly { type: string; issued_date: Date | null }[]): Date | null {
  const dates = licences.filter((l) => l.type === 'BUSINESS_LICENSE' && l.issued_date).map((l) => (l.issued_date as Date).getTime());
  return dates.length ? new Date(Math.min(...dates)) : null;
}

/** What a schedule row needs to say how it counts cycles and when it stops. */
export interface ScheduleCycles {
  frequency: Frequency;
  due_day: number | null;
  start_date: Date;
  end_date: Date | null;
  last_generated_to: Date | null;
  calc_params: unknown;
  obligation_type: { default_due_day: number };
  project: { end_date: Date | null; licenses: readonly { type: string; issued_date: Date | null; expiry_date: Date | null }[] };
}

/** The rule of a STARTED schedule: anchored ones keep their anchor in `start_date` (set on the first approval). */
export const ruleOf = (s: ScheduleCycles): CycleRule => ({
  frequency: s.frequency,
  anchor: cycleModeOf(s.calc_params) && s.last_generated_to ? s.start_date : null,
  dueDay: s.due_day ?? s.obligation_type.default_due_day,
});

/** The schedule's stop date (see `stopDateOf`). */
export const scheduleStopOf = (s: ScheduleCycles): Date | null =>
  stopDateOf(s.end_date, s.project.end_date, licenceExpiryOf(s.project.licenses));

/** What the form asked for: a mode, and the day for CUSTOM. */
export interface CycleAsk {
  mode: CycleMode;
  date?: Date;
}

/** How the next obligation of a project counts its period (see `cycleChoiceOf`). */
export interface CycleChoice {
  /** The schedule has no approved obligation yet: this one fixes the anchor (the form offers the choice). */
  first: boolean;
  mode: CycleMode | null;
  /** null = calendar cycles. */
  anchor: Date | null;
  /** The earliest day a chosen anchor may be (the business licence start). */
  minDate: Date | null;
  beforeLicence: boolean;
}

/**
 * The anchor for a project's next obligation. Before the first approval the asked (or saved) mode
 * decides — APPROVAL proposes today and is fixed when the head approves, CUSTOM uses the chosen
 * day; once started, the schedule's own rule applies. `fallback` = the mode when nothing was asked
 * or saved (the form proposes APPROVAL; the API and the Excel import keep calendar cycles).
 */
export function cycleChoiceOf(
  s: Omit<ScheduleCycles, 'frequency' | 'due_day' | 'obligation_type'> | null,
  frequency: Frequency,
  asked: CycleAsk | undefined,
  fallback: CycleMode | null,
  today: Date,
): CycleChoice {
  const saved = s ? cycleModeOf(s.calc_params) : null;
  const first = !!s && !s.last_generated_to && frequency !== 'ONE_TIME';
  if (!first) return { first, mode: saved, anchor: s && saved ? s.start_date : null, minDate: null, beforeLicence: false };
  const minDate = licenceStartOf(s.project.licenses);
  const mode = asked?.mode ?? saved ?? fallback;
  const anchor =
    mode === 'APPROVAL' ? today : mode === 'CUSTOM' ? (asked?.date ?? (saved === 'CUSTOM' ? s.start_date : today)) : null;
  // Only a CHOSEN day is held to the licence start; the approval day is whatever day the head decides.
  return { first, mode, anchor, minDate, beforeLicence: mode === 'CUSTOM' && !!anchor && !!minDate && anchor < minDate };
}

/** The period of the next obligation on `day`: an anchored first one is cycle 0 whenever it is made. */
export function choiceCycle(c: CycleChoice, frequency: Frequency, dueDay: number, day: Date): Cycle {
  if (!c.anchor) return currentCycle(day, frequency, dueDay);
  return c.first ? anchoredCycle(c.anchor, frequency, 0) : cycleOn({ frequency, anchor: c.anchor, dueDay }, day);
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
