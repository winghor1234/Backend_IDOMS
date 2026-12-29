import type { ApprovalRequestView } from '@/modules/approvals/approval.types';

/** Money is BigInt in the DB and a decimal STRING on the wire (kip can exceed 2^53 in sums). */
export interface ObligationListItem {
  id: bigint;
  code: string;
  status: string;
  /** Pipeline stage 0–5; null for CANCELLED. */
  stage: number | null;
  period_start: string;
  period_end: string;
  due_date: string;
  overdue: boolean;
  amount: string;
  balance: string;
  paid_total: string;
  type: { id: bigint; code: string; name: string; frequency: string };
  project: { id: bigint; code: string; name: string; sector: string; province: string | null };
  company: { id: bigint; name: string; tin: string };
  /** The company's primary contact (section 3), if any. */
  contact: { name: string; phone: string | null } | null;
  /** "ບັນທຶກການຕິດຕາມ" so far: how many, and the latest. */
  follow_up: { count: number; last: FollowUpView | null };
  updated_at: string;
  /** Created by the automatic cycles (has a schedule), not by hand. */
  auto: boolean;
}

/** One contact with the company while it owes money (ການຕິດຕາມ / ທວງ). */
export interface FollowUpView {
  id: bigint;
  type: string;
  result: string | null;
  next_follow_up: string | null;
  contacted_at: string;
  actor: { id: bigint; name: string } | null;
}

export interface ObligationHistoryView {
  id: bigint;
  from_status: string | null;
  to_status: string;
  action: string;
  note: string | null;
  actor: { id: bigint; name: string } | null;
  created_at: string;
}

export interface ObligationDetailView extends ObligationListItem {
  currency_code: string;
  waived_total: string;
  note: string | null;
  editable: boolean;
  cancelled_reason: string | null;
  approved_at: string | null;
  notified_at: string | null;
  closed_at: string | null;
  created_by: bigint | null;
  created_at: string;
  history: ObligationHistoryView[];
  /** Every follow-up, newest first. */
  follow_ups: FollowUpView[];
  /** Payments recorded against it, newest first (amount = the part allocated here). */
  payments: ObligationPaymentView[];
  /** ຄຳຄັດຄ້ານ / ຂໍຜ່ອນຜັນ, newest first. */
  objections: ObjectionView[];
  /** The live (not revoked) certificate, once one is prepared. */
  certificate: { id: bigint; code: string; status: string } | null;
  approval: ApprovalRequestView | null;
  approval_history: ApprovalRequestView[];
  /** ຫຼັກຖານປະກອບ — at least one before it can be sent for review. */
  documents: ObligationDocumentView[];
}

export interface ObligationDocumentView {
  id: bigint;
  kind: string;
  title: string | null;
  file_id: bigint;
  filename: string | null;
  content_type: string | null;
  size_bytes: number | null;
  created_at: string;
}

/** GET /obligations/summary — the list page's figures for the current filters. */
export interface ObligationSummary {
  /** Count per pipeline stage 0–5 (the tabs; the stage filter itself is ignored). */
  by_stage: number[];
  /** Rows the filters match, and their total amount. */
  count: number;
  amount: string;
  /** What every open (notified … verifying) obligation still owes. */
  outstanding: string;
}

export interface ObjectionView {
  id: bigint;
  type: string;
  reason: string;
  requested_amount: string | null;
  approved_amount: string | null;
  new_due_date: string | null;
  status: string;
  decision_note: string | null;
  decided_at: string | null;
  created_by: bigint | null;
  created_at: string;
}

export interface ObligationStats {
  /** Count per status (statuses with none are absent). */
  by_status: Partial<Record<string, number>>;
  /** Count per pipeline stage 0–5. */
  by_stage: number[];
  /** Still owing (NOTIFIED … VERIFYING): count and summed balance. */
  open: { count: number; amount: string };
  /** Open and past due. */
  overdue: { count: number; amount: string };
}

export interface ObligationPaymentView {
  id: bigint;
  code: string;
  amount: string;
  paid_date: string;
  channel: string;
  bank: string | null;
  bank_reference: string | null;
  status: string;
  receipt_no: string | null;
  reject_reason: string | null;
  note: string | null;
  created_by: bigint | null;
  created_at: string;
}

export interface ObligationTypeView {
  id: bigint;
  code: string;
  name: string;
  frequency: string;
  default_due_day: number;
}

/** What "ສ້າງພັນທະ" proposes: the cycle today falls in, its amount and due date. */
export interface DefaultTermsView {
  /** ວັນເລີ່ມນັບງວດ — offered only for a project's first obligation (null = already fixed / calendar). */
  cycle_start: { mode: 'APPROVAL' | 'CUSTOM'; date: string; min_date: string | null; before_licence: boolean } | null;
  /** Cycles are counted from an anchor day (they end on the day the next starts, which is the due date). */
  anchored: boolean;
  /** Automatic cycles stop here: the business licence expiry or the project end (null = no stop). */
  stop_date: string | null;
  obligation_type_id: bigint;
  period_start: string;
  period_end: string;
  due_date: string;
  amount: bigint;
  /** The department period that set the due date, or null = the project's own schedule. */
  period: { id: bigint; code: string; name: string } | null;
}
