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
  updated_at: string;
  /** Created by the automatic cycles (has a schedule), not by hand. */
  auto: boolean;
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
  /** Payments recorded against it, newest first (amount = the part allocated here). */
  payments: ObligationPaymentView[];
  /** ຄຳຄັດຄ້ານ / ຂໍຜ່ອນຜັນ, newest first. */
  objections: ObjectionView[];
  /** The live (not revoked) certificate, once one is prepared. */
  certificate: { id: bigint; code: string; status: string } | null;
  approval: ApprovalRequestView | null;
  approval_history: ApprovalRequestView[];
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
