import type { Frequency, PeriodPlanStatus, Sector } from '@/generated/prisma/client';

/** The cycles a plan can have (no half-year: no obligation type is half-yearly). */
export const PLAN_FREQUENCIES = ['MONTHLY', 'QUARTERLY', 'YEARLY'] as const;
export type PlanFrequency = (typeof PLAN_FREQUENCIES)[number];

const MONTHS: Record<PlanFrequency, number> = { MONTHLY: 1, QUARTERLY: 3, YEARLY: 12 };

const LAO_MONTHS = [
  'ມັງກອນ',
  'ກຸມພາ',
  'ມີນາ',
  'ເມສາ',
  'ພຶດສະພາ',
  'ມິຖຸນາ',
  'ກໍລະກົດ',
  'ສິງຫາ',
  'ກັນຍາ',
  'ຕຸລາ',
  'ພະຈິກ',
  'ທັນວາ',
];

export interface PlanTerms {
  fiscal_year: number;
  frequency: PlanFrequency;
  due_day: number;
  annual_deadline: Date;
}

export interface PlannedCycle {
  name: string;
  start: Date;
  end: Date;
  due: Date;
}

const utc = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d));

/**
 * The cycles of a plan's year: due on `due_day` of the cycle's last month (clamped to its
 * length); the yearly cycle is due on the annual deadline.
 */
export function planCycles(p: PlanTerms): PlannedCycle[] {
  const step = MONTHS[p.frequency];
  const y = p.fiscal_year;
  const out: PlannedCycle[] = [];
  for (let m = 0; m < 12; m += step) {
    const last = m + step - 1;
    const end = utc(y, last + 1, 0);
    const due = p.frequency === 'YEARLY' ? p.annual_deadline : utc(y, last, Math.min(Math.max(p.due_day, 1), end.getUTCDate()));
    out.push({ name: cycleName(p.frequency, y, m), start: utc(y, m, 1), end, due });
  }
  return out;
}

function cycleName(f: PlanFrequency, year: number, firstMonth: number): string {
  if (f === 'MONTHLY') return `ງວດ${LAO_MONTHS[firstMonth]} ${year}`;
  if (f === 'QUARTERLY') return `ງວດໄຕມາດ ${firstMonth / 3 + 1} / ${year}`;
  return `ງວດປະຈຳປີ ${year}`;
}

/** Two active plans may not both set the due date of the same sector's cycle. */
export function plansOverlap(
  a: { fiscal_year: number; frequency: Frequency; sectors: readonly Sector[] },
  b: { fiscal_year: number; frequency: Frequency; sectors: readonly Sector[] },
): boolean {
  return a.fiscal_year === b.fiscal_year && a.frequency === b.frequency && a.sectors.some((s) => b.sectors.includes(s));
}

/** What a published plan may no longer change (its cycles already exist and set due dates). */
export function lockedChange(
  status: PeriodPlanStatus,
  before: { fiscal_year: number; frequency: Frequency },
  after: { fiscal_year: number; frequency: Frequency },
): boolean {
  return status === 'ACTIVE' && (before.fiscal_year !== after.fiscal_year || before.frequency !== after.frequency);
}

export const PERIOD_STATUSES = ['open', 'overdue', 'draft', 'closed'] as const;
export type PeriodStatus = (typeof PERIOD_STATUSES)[number];

/** ຮ່າງ / ປິດງວດ / ເກີນກຳນົດ (past due + grace with someone still owing) / ເປີດຮັບຊຳລະ. */
export function periodStatus(
  p: { planStatus: PeriodPlanStatus; closedAt: Date | null; due: Date; graceDays: number; left: number },
  today: Date,
): PeriodStatus {
  if (p.planStatus === 'DRAFT') return 'draft';
  if (p.closedAt) return 'closed';
  const lateAfter = p.due.getTime() + p.graceDays * 86_400_000;
  return today.getTime() > lateAfter && p.left > 0 ? 'overdue' : 'open';
}

/** An obligation belongs to the cycle whose dates hold its own period start. */
export function inCycle(
  o: { frequency: Frequency; sector: Sector; period_start: Date },
  c: { frequency: Frequency; sectors: readonly Sector[]; start: Date; end: Date },
): boolean {
  return (
    o.frequency === c.frequency &&
    c.sectors.includes(o.sector) &&
    o.period_start.getTime() >= c.start.getTime() &&
    o.period_start.getTime() <= c.end.getTime()
  );
}

export interface CoverageRow {
  status: string;
  amount: bigint;
  paid_total: bigint;
}

/** ຊຳລະແລ້ວ x / N ທຸລະກິດ and the money of a cycle. */
export function coverage(rows: readonly CoverageRow[]) {
  const paid = rows.filter((r) => r.status === 'CLOSED').length;
  return {
    covered: rows.length,
    paid,
    left: rows.length - paid,
    expected: rows.reduce((s, r) => s + r.amount, 0n),
    received: rows.reduce((s, r) => s + r.paid_total, 0n),
  };
}
