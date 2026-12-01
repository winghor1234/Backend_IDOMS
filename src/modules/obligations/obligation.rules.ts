import type { ObligationStatus } from '@/generated/prisma/client';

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
/** Statuses still owing money — used for "overdue". */
export const OPEN: readonly ObligationStatus[] = ['NOTIFIED', 'COLLECTING', 'ESCALATED', 'OBJECTION', 'VERIFYING'];

export const isEditable = (s: ObligationStatus): boolean => EDITABLE.includes(s);

/** Past its due date and not yet settled. */
export function isOverdue(status: ObligationStatus, dueDate: Date, today = new Date()): boolean {
  const day = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()));
  return OPEN.includes(status) && dueDate < day;
}

/** The current calendar month as a period, due on `dueDay` of the following month. */
export function defaultPeriod(today: Date, dueDay: number): { start: Date; end: Date; due: Date } {
  const y = today.getUTCFullYear();
  const m = today.getUTCMonth();
  const start = new Date(Date.UTC(y, m, 1));
  const end = new Date(Date.UTC(y, m + 1, 0));
  const lastOfNext = new Date(Date.UTC(y, m + 2, 0)).getUTCDate();
  const due = new Date(Date.UTC(y, m + 1, Math.min(Math.max(dueDay, 1), lastOfNext)));
  return { start, end, due };
}

/** `2026-11-30` → `2611` (the OB-YYMM-NNNN period key). */
export const periodKeyOf = (d: Date): string =>
  `${String(d.getUTCFullYear()).slice(2)}${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
