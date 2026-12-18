import type { ApprovalType, ComplaintStatus, StepRole } from '@/generated/prisma/client';
import { STEP_PERMISSIONS } from '@/modules/approvals/approval.rules';
import { DEFAULT_SLA_DAYS } from '@/modules/approvals/approval.steps';
import { ESCALATE_AFTER_DAYS } from '@/modules/reports/report.rules';

export const TASK_KINDS = [
  'APPROVAL',
  'COLLECT',
  'FIX_OBLIGATION',
  'FIX_PROJECT',
  'VERIFY_PAYMENT',
  'RESUBMIT_PAYMENT',
  'CERTIFICATE',
  'AUDIT',
  'COMPLAINT',
  'FAILED_MESSAGES',
] as const;
export type TaskKind = (typeof TASK_KINDS)[number];

/** "ວຽກຂອງຂ້ອຍ" groups: past the deadline, due today, within 7 days, later. */
export const TASK_BUCKETS = ['over', 'today', 'week', 'later'] as const;
export type TaskBucket = (typeof TASK_BUCKETS)[number];

/** Days a returned record / a payment waiting for a check has before it counts as late (= an approval step's SLA). */
export const FIX_DAYS = DEFAULT_SLA_DAYS;
/** Days to issue the certificate of a closed obligation. */
export const CERT_DAYS = 7;
/** An overdue obligation is chased this many days before it should be escalated. */
export const CHASE_DAYS = ESCALATE_AFTER_DAYS;
/** "ໃກ້ຄົບກຳນົດ" window on the tracking dashboard. */
export const DUE_SOON_DAYS = 14;
const WEEK_DAYS = 7;
const DAY_MS = 86_400_000;

export const addDays = (d: Date, days: number): Date => new Date(d.getTime() + days * DAY_MS);
export const daysBetween = (from: Date, to: Date): number => Math.round((to.getTime() - from.getTime()) / DAY_MS);
/** A timestamp cut to its UTC day, so day counts compare whole days. */
export const dayOf = (d: Date): Date => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));

export function bucketOf(due: Date, today: Date): TaskBucket {
  const left = daysBetween(today, dayOf(due));
  if (left < 0) return 'over';
  if (left === 0) return 'today';
  return left <= WEEK_DAYS ? 'week' : 'later';
}

/** The SLA bar: days used of the days allowed, and how late. */
export function progressOf(start: Date, due: Date, today: Date): { used: number; total: number; late_days: number } {
  const from = dayOf(start);
  const to = dayOf(due);
  return {
    used: Math.max(0, daysBetween(from, today)),
    total: Math.max(1, daysBetween(from, to)),
    late_days: Math.max(0, daysBetween(to, today)),
  };
}

/** The step of a complaint that waits for this user, or null (mirrors the complaint routes' gates). */
export type ComplaintStep = 'receive' | 'review' | 'assign' | 'start' | 'investigate' | 'close';
export function complaintStep(
  c: { status: ComplaintStatus; officer_id: bigint | null },
  userId: bigint,
  perms: readonly string[],
): ComplaintStep | null {
  const manage = perms.includes('complaints.manage');
  const mine = c.officer_id === userId && perms.includes('complaints.work');
  switch (c.status) {
    case 'NEW':
      return manage ? 'receive' : null;
    case 'RECEIVED':
      return manage ? 'review' : null;
    case 'REVIEWING':
      return perms.includes('complaints.assign') ? 'assign' : null;
    case 'ASSIGNED':
      return mine ? 'start' : null;
    case 'INVESTIGATING':
      return mine ? 'investigate' : null;
    case 'RESOLVED':
    case 'REJECTED':
      return manage ? 'close' : null;
    default:
      return null;
  }
}

/** The parts of an approval request that decide who may act on its open step. */
export interface DecidableView {
  type: ApprovalType;
  current_step: number;
  submitted_by: bigint | null;
  steps: { step_no: number; role: StepRole; decision: string | null; actor_id: bigint | null; assignee_ids: bigint[] }[];
}

/** True when this user may decide the open step (same checks as `assertCanDecide`, without throwing). */
export function canDecide(r: DecidableView, userId: bigint, perms: readonly string[]): boolean {
  const step = r.steps.find((s) => s.step_no === r.current_step);
  if (!step || step.role === 'PROPOSER') return false;
  if (step.assignee_ids.length > 0) {
    if (!step.assignee_ids.includes(userId)) return false;
  } else {
    const needed = STEP_PERMISSIONS[r.type]?.[step.role];
    if (!needed || !perms.includes(needed)) return false;
  }
  if (r.submitted_by === userId) return false;
  return !r.steps.some((s) => s.step_no !== step.step_no && s.decision && s.actor_id === userId);
}

/** Most urgent first: by deadline, then by kind for a stable order. */
export function byUrgency<T extends { due: string; kind: TaskKind }>(a: T, b: T): number {
  return a.due.localeCompare(b.due) || TASK_KINDS.indexOf(a.kind) - TASK_KINDS.indexOf(b.kind);
}
