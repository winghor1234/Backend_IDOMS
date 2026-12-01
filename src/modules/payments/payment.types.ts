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
  obligations: {
    id: bigint;
    code: string;
    status: string;
    type: string;
    project: { id: bigint; code: string; name: string };
    amount: string;
  }[];
}

export interface FinanceSummary {
  /** Recorded, waiting for finance (ລໍຖ້າຢືນຢັນ). */
  waiting: { amount: string; count: number };
  /** Verified — receipts issued (ຮັບແລ້ວ). */
  received: { amount: string; count: number };
  /** Notified / collecting / escalated balances (ຍັງຄ້າງຊຳລະ). */
  outstanding: { amount: string; count: number };
}
