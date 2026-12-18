import type { AuditCategory, AuditMark, AuditVerdict, FindingSeverity, Sector } from '@/generated/prisma/client';

export const AUDIT_CATEGORIES = ['LICENSE', 'PAYMENT', 'ENVIRONMENT', 'REPORTING'] as const satisfies readonly AuditCategory[];
export const AUDIT_TYPES = ['ANNUAL', 'RANDOM', 'FOLLOW_UP', 'COMPLAINT'] as const;
export const AUDIT_MARKS = ['PASS', 'PARTIAL', 'FAIL'] as const satisfies readonly AuditMark[];
/** List tabs: WAIT = still open, the rest = the submitted verdict. */
export const AUDIT_TABS = ['WAIT', 'OK', 'PARTIAL', 'NON'] as const;
export type AuditTab = (typeof AUDIT_TABS)[number];

export const WEIGHT_MIN = 1;
export const WEIGHT_MAX = 40;
/** A finding with no audit due date gets this many days from the submit. */
export const FINDING_DAYS = 30;
/** The history page compares this many years. */
export const HISTORY_YEARS = 3;

const POINTS: Record<AuditMark, number> = { PASS: 1, PARTIAL: 0.5, FAIL: 0 };

export interface Thresholds {
  ok_min: number;
  partial_min: number;
}
export const DEFAULT_THRESHOLDS: Thresholds = { ok_min: 80, partial_min: 60 };

export interface Markable {
  weight: number;
  is_mandatory: boolean;
  result: AuditMark | null;
  note: string | null;
}

export const verdictOf = (score: number, t: Thresholds): AuditVerdict =>
  score >= t.ok_min ? 'OK' : score >= t.partial_min ? 'PARTIAL' : 'NON';

/**
 * Score of the marked items, 0–100: weights are scaled to 100, so a library whose weights do not
 * add up to 100 still scores fairly. A failed mandatory item caps the verdict at PARTIAL.
 */
export function scoreOf(items: Markable[], t: Thresholds): { score: number; verdict: AuditVerdict } {
  const marked = items.filter((i) => i.result);
  const weight = marked.reduce((s, i) => s + i.weight, 0);
  const earned = marked.reduce((s, i) => s + i.weight * POINTS[i.result as AuditMark], 0);
  const score = weight ? Math.round((earned / weight) * 100) : 0;
  const verdict = verdictOf(score, t);
  const mandatoryFailed = marked.some((i) => i.is_mandatory && i.result === 'FAIL');
  return { score, verdict: verdict === 'OK' && mandatoryFailed ? 'PARTIAL' : verdict };
}

const needsNote = (i: Markable) => (i.result === 'PARTIAL' || i.result === 'FAIL') && !i.note?.trim();

/** Why an assessment cannot be sent yet, or null when it can. */
export function submitProblem(items: (Markable & { code: string })[]): string | null {
  if (!items.length) return 'The audit has no criteria';
  const open = items.filter((i) => !i.result).length;
  if (open) return `${open} criteria are not assessed yet`;
  const noNote = items.filter(needsNote).map((i) => i.code);
  return noNote.length ? `A note is required for ${noNote.join(', ')}` : null;
}

export const severityOf = (mark: AuditMark): FindingSeverity => (mark === 'FAIL' ? 'HIGH' : 'MEDIUM');
export const needsFinding = (mark: AuditMark | null): mark is 'PARTIAL' | 'FAIL' => mark === 'PARTIAL' || mark === 'FAIL';

/** A criterion applies to a project when it lists no sectors or lists the project's one. */
export const appliesTo = (sectors: Sector[], sector: Sector): boolean => !sectors.length || sectors.includes(sector);

export const tabOf = (verdict: AuditVerdict | null): AuditTab => verdict ?? 'WAIT';

/** `C-07` → the next free `C-NN`. */
export function nextCriterionCode(codes: string[]): string {
  const top = codes.reduce((m, c) => Math.max(m, Number(c.replace(/\D/g, '')) || 0), 0);
  return `C-${String(top + 1).padStart(2, '0')}`;
}

/** `AUD-2026-0018` + `C-05` → `F-2026-0018-05` (one finding per criterion, so it stays stable). */
export const findingCode = (auditCode: string, itemCode: string): string =>
  `${auditCode.replace(/^AUD/, 'F')}-${itemCode.replace(/^C-/, '')}`;

export const thresholdProblem = (t: Thresholds): string | null =>
  t.partial_min >= t.ok_min ? 'The "partial" score must be below the "compliant" score' : null;

/** Average of the numbers, rounded; null for none. */
export function average(values: number[]): number | null {
  return values.length ? Math.round(values.reduce((s, v) => s + v, 0) / values.length) : null;
}

/** Points per category (0–100) over the given marked items — "ອັດຕາຜ່ານຕາມໝວດເກນ". */
export function categoryRates(items: { category: AuditCategory; weight: number; result: AuditMark | null }[]) {
  return AUDIT_CATEGORIES.map((category) => {
    const mine = items.filter((i) => i.category === category && i.result);
    const weight = mine.reduce((s, i) => s + i.weight, 0);
    const earned = mine.reduce((s, i) => s + i.weight * POINTS[i.result as AuditMark], 0);
    return { category, pct: weight ? Math.round((earned / weight) * 100) : null };
  });
}

export const VERDICT_LO: Record<AuditTab, string> = {
  OK: 'ປະຕິບັດຕາມ',
  PARTIAL: 'ປະຕິບັດບາງສ່ວນ',
  NON: 'ບໍ່ປະຕິບັດຕາມ',
  WAIT: 'ລໍຖ້າປະເມີນ',
};
export const AUDIT_TYPE_LO: Record<(typeof AUDIT_TYPES)[number], string> = {
  ANNUAL: 'ປະຈຳປີ',
  RANDOM: 'ສຸ່ມກວດ',
  FOLLOW_UP: 'ຕິດຕາມຜົນ',
  COMPLAINT: 'ຈາກຄຳຮ້ອງທຸກ',
};
