import type { Frequency, PeriodPlanStatus, Sector } from '@/generated/prisma/client';
import type { PeriodStatus } from '@/modules/periods/period.rules';

/** The plan behind a period (form sections 1–3). */
export interface PlanView {
  id: bigint;
  name: string;
  fiscal_year: number;
  frequency: Frequency;
  due_day: number;
  grace_days: number;
  annual_deadline: string;
  sectors: Sector[];
  advance_days: number[];
  status: PeriodPlanStatus;
  published_at: Date | null;
}

/** One row of the period list. */
export interface PeriodListItem {
  id: bigint;
  code: string;
  name: string;
  frequency: Frequency;
  fiscal_year: number;
  period_start: string;
  period_end: string;
  due_date: string;
  status: PeriodStatus;
  closed_at: Date | null;
  covered: number;
  paid: number;
  left: number;
  expected: bigint;
  received: bigint;
}

export interface PeriodList {
  items: PeriodListItem[];
  /** Tab counts — ignore the status filter. */
  counts: Record<PeriodStatus | 'all', number>;
}

/** A business in the period: its obligation, the original due date and a requested / granted new one. */
export interface PeriodObligation {
  id: bigint;
  code: string;
  status: string;
  company: string;
  project: string;
  amount: bigint;
  balance: bigint;
  due_date: string;
  revised_due: string | null;
}

/** ຄຳຮ້ອງໃນງວດນີ້ — objections / extensions filed on its obligations. */
export interface PeriodRequest {
  id: bigint;
  obligation_id: bigint;
  obligation_code: string;
  company: string;
  type: string;
  status: string;
  new_due_date: string | null;
}

export interface PeriodLogEntry {
  id: bigint;
  action: string;
  entity_type: string;
  changes: unknown;
  actor_name: string | null;
  created_at: Date;
}

export interface PeriodDetail extends PeriodListItem {
  plan: PlanView;
  obligations: PeriodObligation[];
  requests: PeriodRequest[];
  log: PeriodLogEntry[];
}

export interface CalendarObligation {
  id: bigint;
  code: string;
  company: string;
  due_date: string;
  balance: bigint;
  status: string;
}

export interface PeriodCalendar {
  periods: PeriodListItem[];
  obligations: CalendarObligation[];
}

/** What sets an obligation's due date (GET /obligations/default-terms reuses it). */
export interface PeriodDue {
  due: Date;
  period: { id: bigint; code: string; name: string };
}
