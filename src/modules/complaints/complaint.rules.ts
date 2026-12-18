import type {
  ComplaintActivity,
  ComplaintCategory,
  ComplaintChannel,
  ComplaintOutcome,
  ComplaintPriority,
  ComplaintStatus,
} from '@/generated/prisma/client';

export const COMPLAINT_CATEGORIES = ['WATER', 'AIR', 'NOISE', 'WASTE', 'LAND', 'OTHER'] as const satisfies readonly ComplaintCategory[];
export const COMPLAINT_PRIORITIES = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'] as const satisfies readonly ComplaintPriority[];
export const COMPLAINT_CHANNELS = ['PHONE', 'WALK_IN', 'LETTER', 'ONLINE'] as const satisfies readonly ComplaintChannel[];
export const COMPLAINT_ACTIVITIES = ['SITE_VISIT', 'INTERVIEW', 'SAMPLING', 'CALL', 'DOCUMENT_CHECK'] as const satisfies readonly ComplaintActivity[];
export const COMPLAINT_STATUSES = [
  'NEW',
  'RECEIVED',
  'REVIEWING',
  'ASSIGNED',
  'INVESTIGATING',
  'RESOLVED',
  'REJECTED',
  'CLOSED',
] as const satisfies readonly ComplaintStatus[];
/** The three findings of "ສະຫຼຸບການແກ້ໄຂ" (REJECTED comes from "ປະຕິເສດ"). */
export const RESOLVE_OUTCOMES = ['SUBSTANTIATED', 'PARTIAL', 'UNSUBSTANTIATED'] as const satisfies readonly ComplaintOutcome[];
export const OUTCOMES = [...RESOLVE_OUTCOMES, 'REJECTED'] as const satisfies readonly ComplaintOutcome[];
/** List tabs besides "all". */
export const COMPLAINT_TABS = ['open', 'unassigned', 'late', 'done'] as const;
export type ComplaintTab = (typeof COMPLAINT_TABS)[number];
export const REPORT_PERIODS = ['month', 'quarter', 'year'] as const;
export type ReportPeriod = (typeof REPORT_PERIODS)[number];

/** Days to resolve, by priority (design: ດ່ວນຫຼາຍ 10 · ສູງ 15 · ກາງ 30 · ຕ່ຳ 45). */
export const SLA_DAYS: Record<ComplaintPriority, number> = { CRITICAL: 10, HIGH: 15, MEDIUM: 30, LOW: 45 };
export const PRIORITY_RANK: Record<ComplaintPriority, number> = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3 };
export const DONE_STATUSES = ['RESOLVED', 'REJECTED', 'CLOSED'] as const satisfies readonly ComplaintStatus[];
export const OPEN_STATUSES = COMPLAINT_STATUSES.filter((s) => !(DONE_STATUSES as readonly string[]).includes(s));
/** Permission codes. */
export const MANAGE = 'complaints.manage';
export const ASSIGN = 'complaints.assign';
export const WORK = 'complaints.work';

const DAY_MS = 86_400_000;

export const addDays = (d: Date, days: number) => new Date(d.getTime() + days * DAY_MS);
export const daysBetween = (from: Date, to: Date) => Math.round((to.getTime() - from.getTime()) / DAY_MS);
export const dueDateOf = (received: Date, priority: ComplaintPriority) => addDays(received, SLA_DAYS[priority]);
export const isOpen = (s: ComplaintStatus) => !(DONE_STATUSES as readonly string[]).includes(s);
export const isLate = (s: ComplaintStatus, due: Date, today: Date) => isOpen(s) && due < today;

/** Each step and the statuses it may start from. */
export type ComplaintStep = 'receive' | 'review' | 'assign' | 'start' | 'entry' | 'resolve' | 'reject' | 'close' | 'edit';
const FROM: Record<ComplaintStep, readonly ComplaintStatus[]> = {
  receive: ['NEW'],
  review: ['RECEIVED'],
  assign: ['NEW', 'RECEIVED', 'REVIEWING', 'ASSIGNED', 'INVESTIGATING'],
  start: ['ASSIGNED'],
  entry: ['INVESTIGATING'],
  resolve: ['INVESTIGATING'],
  reject: ['NEW', 'RECEIVED', 'REVIEWING', 'ASSIGNED'],
  close: ['RESOLVED', 'REJECTED'],
  edit: COMPLAINT_STATUSES.filter((s) => s !== 'CLOSED'),
};
export const canStep = (step: ComplaintStep, s: ComplaintStatus) => FROM[step].includes(s);

const MOVES_TO: Partial<Record<ComplaintStep, ComplaintStatus>> = {
  receive: 'RECEIVED',
  review: 'REVIEWING',
  start: 'INVESTIGATING',
  resolve: 'RESOLVED',
  reject: 'REJECTED',
  close: 'CLOSED',
};
/** The status after a step; assigning moves only a not-yet-assigned complaint (a reassign keeps it). */
export function statusAfter(step: ComplaintStep, s: ComplaintStatus): ComplaintStatus {
  if (step === 'assign') return ['NEW', 'RECEIVED', 'REVIEWING'].includes(s) ? 'ASSIGNED' : s;
  return MOVES_TO[step] ?? s;
}

/** "ຕ້ອງດຳເນີນການກ່ອນ": late first, then priority, then the nearest due date. */
export function byUrgency<T extends { late: boolean; priority: ComplaintPriority; due_date: string }>(a: T, b: T): number {
  if (a.late !== b.late) return a.late ? -1 : 1;
  return PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] || a.due_date.localeCompare(b.due_date);
}

/** The report's period, ending today: this month, this quarter or this year. */
export function periodRange(period: ReportPeriod, today: Date): { from: Date; to: Date } {
  const y = today.getUTCFullYear();
  const m = today.getUTCMonth();
  const startMonth = period === 'month' ? m : period === 'quarter' ? m - (m % 3) : 0;
  return { from: new Date(Date.UTC(y, startMonth, 1)), to: today };
}

/** `YYYY-MM` of the `count` months ending with `to`'s month, oldest first. */
export function lastMonths(to: Date, count: number): string[] {
  return Array.from({ length: count }, (_, i) => {
    const d = new Date(Date.UTC(to.getUTCFullYear(), to.getUTCMonth() - (count - 1 - i), 1));
    return d.toISOString().slice(0, 7);
  });
}

export interface ReportSource {
  category: ComplaintCategory;
  received_date: Date;
  due_date: Date;
  decided_at: Date | null;
}
export interface CategoryFigures {
  received: number;
  done: number;
  on_time_pct: number | null;
  avg_days: number | null;
}

const pct = (n: number, of: number) => (of ? Math.round((n / of) * 100) : null);

/** Received / done / on time / average days of a set of complaints. */
export function figuresOf(rows: ReportSource[]): CategoryFigures {
  const done = rows.filter((r) => r.decided_at);
  const onTime = done.filter((r) => (r.decided_at as Date) < addDays(r.due_date, 1)).length;
  const days = done.map((r) => daysBetween(r.received_date, r.decided_at as Date));
  return {
    received: rows.length,
    done: done.length,
    on_time_pct: pct(onTime, done.length),
    avg_days: days.length ? Math.round(days.reduce((a, b) => a + b, 0) / days.length) : null,
  };
}

/** Lao labels for the Excel files. */
export const CATEGORY_LO: Record<ComplaintCategory, string> = {
  WATER: 'ມົນລະພິດນ້ຳ',
  AIR: 'ຝຸ່ນ ແລະອາກາດ',
  NOISE: 'ສຽງລົບກວນ',
  WASTE: 'ສິ່ງເສດເຫຼືອ',
  LAND: 'ກໍ່ສ້າງ ແລະທີ່ດິນ',
  OTHER: 'ອື່ນໆ',
};
export const PRIORITY_LO: Record<ComplaintPriority, string> = { CRITICAL: 'ດ່ວນຫຼາຍ', HIGH: 'ສູງ', MEDIUM: 'ກາງ', LOW: 'ຕ່ຳ' };
export const STATUS_LO: Record<ComplaintStatus, string> = {
  NEW: 'ໃໝ່',
  RECEIVED: 'ຮັບເລື່ອງແລ້ວ',
  REVIEWING: 'ກຳລັງພິຈາລະນາ',
  ASSIGNED: 'ມອບໝາຍແລ້ວ',
  INVESTIGATING: 'ກຳລັງສືບສວນ',
  RESOLVED: 'ແກ້ໄຂແລ້ວ',
  REJECTED: 'ປະຕິເສດ',
  CLOSED: 'ປິດ',
};
export const CHANNEL_LO: Record<ComplaintChannel, string> = { PHONE: 'ໂທລະສັບ', WALK_IN: 'ມາດ້ວຍຕົນເອງ', LETTER: 'ໜັງສື', ONLINE: 'ອອນໄລນ' };
export const OUTCOME_LO: Record<ComplaintOutcome, string> = {
  SUBSTANTIATED: 'ຄຳຮ້ອງມີມູນ',
  PARTIAL: 'ມີມູນບາງສ່ວນ',
  UNSUBSTANTIATED: 'ບໍ່ມີມູນ',
  REJECTED: 'ປະຕິເສດ (ນອກຂອບເຂດ)',
};
