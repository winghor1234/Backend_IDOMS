import { OBLIGATION_STATUS_LO } from '@/common/locale/lao-labels';
import { isoDate, todayUtc } from '@/common/utils/date-only';
import { FIELDS } from '@/modules/imports/import.fields';
import { importLookupRepository } from '@/modules/imports/import-lookup.repository';
import {
  basicErrors,
  dmy,
  type MatchCard,
  matchBank,
  parseAmount,
  parseDay,
  type RowError,
  sameTin,
} from '@/modules/imports/import.rules';
import { bad, type Checked, type Data, dataOf, type ImportHandler, markRepeats, otherBranch } from '@/modules/imports/handlers/handler';
import { PAYABLE } from '@/modules/obligations/obligation.rules';
import { BANK_CODES } from '@/modules/payments/payment.schema';
import { paymentService } from '@/modules/payments/payment.service';

/** ຂໍ້ມູນການຊຳລະພັນທະ: each row is recorded like "ບັນທຶກການຊຳລະ" → waits for finance (PENDING_VERIFY). */
interface PaymentValue {
  obligation_id: bigint;
  amount: bigint;
  paid_date: Date;
  bank: (typeof BANK_CODES)[number] | null;
  reference: string;
  note: string;
}

type Key = 'obligation_code' | 'tin' | 'amount' | 'paid_on' | 'bank' | 'reference' | 'note';
const MAX = { obligation_code: 32, tin: 32, reference: 64, note: 1000 };
export const kipText = (n: bigint): string => `${n.toLocaleString('en')} ₭`;

type Recorded = Awaited<ReturnType<typeof importLookupRepository.paymentsByReference>>[number];

/** The duplicate card of a slip already recorded — it can only be skipped. */
function recordedCard(p: Recorded, data: Data<Key>): MatchCard {
  const paid = parseDay(data.paid_on);
  const amount = parseAmount(data.amount);
  return {
    title: `${p.allocations[0]?.obligation.code ?? p.code} · ${kipText(p.amount)}`,
    key: p.bank_reference ?? '',
    old: [
      ['paid_on', dmy(p.paid_date)],
      ['amount', kipText(p.amount)],
      ['receipt', p.receipt_no ?? '—'],
    ],
    new: [
      ['paid_on', paid ? dmy(paid) : data.paid_on],
      ['amount', amount ? kipText(amount) : data.amount],
      ['receipt', '—'],
    ],
    can_update: false,
    can_create: false,
    update_block: 'PAYMENT_RECORDED',
  };
}

export const paymentHandler: ImportHandler<PaymentValue> = {
  async check(organizationId, raw, scope) {
    const rows = raw.map((r) => ({ row_no: r.row_no, data: dataOf<Key>(r.data) }));
    const codes = [...new Set(rows.map((r) => r.data.obligation_code).filter(Boolean))];
    const refs = [...new Set(rows.map((r) => r.data.reference).filter(Boolean))];
    const [obligations, payments] = await Promise.all([
      importLookupRepository.obligationsByCode(organizationId, codes),
      importLookupRepository.paymentsByReference(organizationId, refs),
    ]);
    const pending = await importLookupRepository.pendingRequestIds(
      organizationId,
      obligations.map((o) => o.id),
    );
    const byCode = new Map(obligations.map((o) => [o.code, o]));
    const byRef = new Map(payments.map((p) => [p.bank_reference ?? '', p]));
    const today = todayUtc();

    const checked = rows.map(({ data }): Checked<PaymentValue> => {
      const errors: RowError[] = basicErrors(FIELDS.PAYMENT, data, MAX);
      const amount = data.amount ? parseAmount(data.amount) : null;
      if (data.amount && (amount === null || amount <= 0n)) errors.push({ field: 'amount', code: 'BAD_NUMBER' });
      const paid = data.paid_on ? parseDay(data.paid_on) : null;
      if (data.paid_on && !paid) errors.push({ field: 'paid_on', code: 'BAD_DATE' });
      else if (paid && paid > today) errors.push({ field: 'paid_on', code: 'FUTURE_DATE', hint: dmy(today) });
      const bank = data.bank ? (matchBank(data.bank, BANK_CODES) as PaymentValue['bank']) : null;
      if (data.bank && !bank) errors.push({ field: 'bank', code: 'BAD_BANK' });

      // A slip already in the system is a duplicate, whatever its obligation's state is now.
      const recorded = byRef.get(data.reference);
      if (recorded) {
        if (errors.length) return bad(errors);
        return { errors, value: null, duplicate_of: recorded.id, match: recordedCard(recorded, data) };
      }

      const o = data.obligation_code ? byCode.get(data.obligation_code) : undefined;
      if (data.obligation_code && !o) errors.push({ field: 'obligation_code', code: 'NO_OBLIGATION' });
      const elsewhere = o ? otherBranch(scope, 'obligation_code', o.project.company) : null;
      if (elsewhere) errors.push(elsewhere);
      else if (o) {
        const tin = o.project.company.tin;
        if (data.tin && !sameTin(data.tin, tin)) errors.push({ field: 'tin', code: 'TIN_MISMATCH', hint: tin });
        if (!PAYABLE.includes(o.status)) {
          errors.push({ field: 'obligation_code', code: 'NOT_PAYABLE', hint: OBLIGATION_STATUS_LO[o.status] ?? o.status });
        } else if (pending.has(o.id.toString())) errors.push({ field: 'obligation_code', code: 'PENDING_REQUEST' });
        else if (amount && amount > o.balance) errors.push({ field: 'amount', code: 'OVER_BALANCE', hint: kipText(o.balance) });
      }
      if (errors.length || !o || !amount || !paid) return bad(errors);
      return {
        errors,
        duplicate_of: null,
        match: null,
        value: { obligation_id: o.id, amount, paid_date: paid, bank, reference: data.reference, note: data.note },
      };
    });
    // One file may not record a reference twice, nor two payments on one obligation (it waits for finance after the first).
    const rowNos = rows.map((r) => r.row_no);
    const refsOnce = markRepeats(checked, rowNos, 'reference', (_, i) => rows[i]?.data.reference || null);
    return markRepeats(refsOnce, rowNos, 'obligation_code', (c, i) => (c.duplicate_of === null ? rows[i]?.data.obligation_code || null : null));
  },

  async commit(ctx, { value }) {
    const p = await paymentService.record(ctx.organizationId, ctx.userId, value.obligation_id, {
      amount: Number(value.amount),
      paid_date: isoDate(value.paid_date),
      channel: value.bank ? 'BANK_TRANSFER' : 'OTHER',
      bank: value.bank,
      bank_reference: value.reference,
      evidence_file_id: ctx.fileId,
      note: value.note || 'ນຳເຂົ້າຈາກ Excel',
    });
    return { outcome: 'CREATED', id: BigInt(p.id) };
  },
};
