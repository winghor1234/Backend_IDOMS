import type { Paginated } from '@/common/utils/pagination';
import type { AgingBucket, PaymentEvent, PayTerms } from './payment.rules';

/** Money is BigInt in the DB and a decimal STRING on the wire. */
export interface PaymentView {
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
  recorded_by: { id: bigint; name: string } | null;
  verified_by: { id: bigint; name: string } | null;
  verified_at: string | null;
  created_at: string;
  company: { id: bigint; name: string; tin: string };
  /** The slip / transfer proof ("ຫຼັກຖານການຊຳລະ"). */
  evidence: { file_id: bigint; filename: string | null; content_type: string | null; size_bytes: number | null } | null;
  obligations: {
    id: bigint;
    code: string;
    status: string;
    type: string;
    project: { id: bigint; code: string; name: string };
    /** The part of this payment that goes to the obligation. */
    amount: string;
    /** The obligation's own figures now ("ກວດຍອດກັບພັນທະ"). */
    obligation_amount: string;
    waived_total: string;
    paid_total: string;
    balance: string;
    due_date: string;
    period_start: string;
    period_end: string;
  }[];
}

export interface PaymentLogItem {
  event: PaymentEvent;
  at: string;
  actor: string | null;
  reason: string | null;
}

export interface PaymentDetail extends PaymentView {
  log: PaymentLogItem[];
}

export interface PaymentList extends Paginated<PaymentView> {
  /** Sum of every row the filters match (all pages). */
  amount: string;
  /** Rows per status under the other filters — the tabs. */
  counts: Record<'all' | string, number>;
}

type Money = { amount: string; count: number };

export interface FinanceSummary {
  /** Recorded, waiting for finance (ລໍຖ້າຢືນຢັນ). */
  waiting: Money;
  /** Verified — receipts issued (ຮັບແລ້ວ), all time and this month. */
  received: Money;
  received_month: Money;
  /** Notified / collecting / escalated / objection balances (ຍັງຄ້າງ). */
  outstanding: Money;
  /** "ການເກັບເງິນລາຍເດືອນ": the last 6 months, oldest first. */
  months: { month: string; received: string; pending: string }[];
  /** "ອາຍຸຍອດຄ້າງ". */
  aging: Record<AgingBucket, string>;
}

export interface PayableOption {
  id: bigint;
  code: string;
  company: string;
  type: string;
  amount: string;
  paid_total: string;
  balance: string;
  due_date: string;
  period_start: string;
  period_end: string;
  /** Null when this obligation cannot be prepaid ahead (not the latest cycle, …). */
  prepay: PrepayView | null;
  /** Registration section 5 — the record form's defaults (channel, bank, months). */
  terms: PayTerms;
}

export interface PrepayView {
  months: number[];
  /** What each next cycle will owe. */
  cycle_amount: string;
  cycle_months: number;
  /** Registration section 5 "ຮອບຊຳລະ" — the default choice. */
  plan_months: number | null;
}

export interface ReferenceMatch {
  match: { id: bigint; code: string; company: string } | null;
}
