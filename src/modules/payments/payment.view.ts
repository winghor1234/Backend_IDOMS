import { fileRefs } from '@/common/files/file-ref.repository';
import { actorNames } from '@/common/people/actor-name.repository';
import { isoDate } from '@/common/utils/date-only';
import type { PaymentRow } from './payment.repository';
import type { PaymentView } from './payment.types';

/** Payment rows → what the API sends (names and file details looked up once per batch). */
export async function toPaymentViews(organizationId: bigint, rows: PaymentRow[]): Promise<PaymentView[]> {
  const [who, meta] = await Promise.all([
    actorNames.lookup(rows.flatMap((p) => [p.created_by, p.verified_by])),
    fileRefs.metaOf(organizationId, rows.flatMap((p) => (p.evidence_file_id ? [p.evidence_file_id] : []))),
  ]);
  return rows.map((p) => ({
    id: p.id,
    code: p.code,
    amount: p.amount.toString(),
    paid_date: isoDate(p.paid_date),
    channel: p.channel,
    bank: p.bank?.code ?? null,
    bank_reference: p.bank_reference,
    status: p.status,
    receipt_no: p.receipt_no,
    reject_reason: p.reject_reason,
    note: p.note,
    recorded_by: who(p.created_by),
    verified_by: who(p.verified_by),
    verified_at: p.verified_at?.toISOString() ?? null,
    created_at: p.created_at.toISOString(),
    company: p.company,
    evidence: p.evidence_file_id ? { file_id: p.evidence_file_id, ...meta(p.evidence_file_id) } : null,
    obligations: p.allocations.map(({ amount, obligation: o }) => ({
      id: o.id,
      code: o.code,
      status: o.status,
      type: o.obligation_type.name,
      project: o.project,
      amount: amount.toString(),
      obligation_amount: o.amount.toString(),
      waived_total: o.waived_total.toString(),
      paid_total: o.paid_total.toString(),
      balance: o.balance.toString(),
      due_date: isoDate(o.due_date),
      period_start: isoDate(o.period_start),
      period_end: isoDate(o.period_end),
    })),
  }));
}
