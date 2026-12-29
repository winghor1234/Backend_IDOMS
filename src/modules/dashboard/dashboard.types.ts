import type { ComplaintStep, TaskBucket, TaskKind } from '@/modules/dashboard/dashboard.rules';
import type { AuditTab } from '@/modules/audits/audit.rules';

export interface Money {
  count: number;
  amount: string;
}

export interface UpcomingDue {
  id: bigint;
  code: string;
  business: string;
  due_date: string;
  balance: string;
  days: number;
}

export interface ObligationFigures {
  /** NOTIFIED … VERIFYING: what businesses were told they owe (balance). */
  owed: Money;
  /** Not yet notified (draft / review / returned): their amount. */
  unsent: string;
  overdue: Money & { max_days: number };
  due_soon: Money & { first_due: string | null };
  returned: { count: number; first_code: string | null };
  /** Pipeline stages 0–5: count and amount. */
  stages: Money[];
  upcoming: UpcomingDue[];
}

export interface ApprovalFigures {
  pending: number;
  late: number;
  /** Requests whose open step this user may decide. */
  mine: number;
  mine_late: number;
  mine_types: number;
  /** Extension / waiver requests (OBJECTION) waiting. */
  extensions: { count: number; first_code: string | null };
}

export interface PaymentFigures {
  waiting: Money;
  received_month: Money;
  /** The last 6 months, oldest first. */
  months: { month: string; received: string; pending: string }[];
}

export interface AuditFigures {
  open_findings: number;
  late_findings: number;
  /** OPEN audits (waiting for the assessment) and the first business names. */
  waiting: { count: number; names: string[] };
  /** Registered businesses by this year's verdict (WAIT = not assessed). */
  compliance: Record<AuditTab, number>;
  non_names: string[];
  businesses: number;
}

export interface ComplaintFigures {
  new: number;
  investigating: number;
  late: number;
  open: number;
  done: number;
  avg_days: number | null;
  /** Open complaints about a known business, and the first one. */
  linked: { count: number; first: { id: bigint; code: string } | null };
}

export interface DashboardSummary {
  /** The user's branch name (null = no branch → every branch). */
  branch: string | null;
  /** Registered businesses (any status but deleted); 0 = the empty dashboard. */
  businesses: number | null;
  /** Registrations sent back for fixing (RETURNED projects). */
  returned_projects: { count: number; first_code: string | null } | null;
  obligations: ObligationFigures | null;
  approvals: ApprovalFigures | null;
  payments: PaymentFigures | null;
  audits: AuditFigures | null;
  complaints: ComplaintFigures | null;
  messages: { failed: number } | null;
}

export interface DashboardTask {
  key: string;
  kind: TaskKind;
  /** The record the action opens (0 for the failed-messages task). */
  ref_id: bigint;
  code: string | null;
  /** Business / complaint title. */
  label: string | null;
  /** APPROVAL: the request type; COLLECT: the obligation status; AUDIT: the audit type. */
  detail: string | null;
  step: ComplaintStep | null;
  amount: string | null;
  count: number | null;
  start: string;
  due: string;
  bucket: TaskBucket;
  used: number;
  total: number;
  late_days: number;
  /** An unassigned complaint the user may take (assign to themselves). */
  claimable: boolean;
}

export interface DashboardTasks {
  items: DashboardTask[];
  counts: Record<TaskBucket | 'all', number>;
}
