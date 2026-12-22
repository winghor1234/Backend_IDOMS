import type { XlsxExport } from '@/common/utils/xlsx';
import type { DataScope } from '@/common/access/data-scope';
import { isoDate, todayUtc } from '@/common/utils/date-only';
import { type PaymentRepository, paymentRepository } from '@/modules/payments/payment.repository';
import { aging, CHANNEL_LO, lastMonths, monthBars, monthRange, PAYMENT_STATUS_LO } from '@/modules/payments/payment.rules';
import type { ExportPaymentsQuery } from '@/modules/payments/payment.schema';
import type { FinanceSummary } from '@/modules/payments/payment.types';
import { toPaymentViews } from '@/modules/payments/payment.view';

const CHART_MONTHS = 6;
const EXPORT_LIMIT = 5000;

const str = (m: { amount: bigint; count: number }) => ({ amount: m.amount.toString(), count: m.count });

/** ການເງິນ overview (KPIs, monthly bars, aging) and the Excel export of the payment list. */
export class FinanceReportService {
  constructor(private readonly repo: PaymentRepository = paymentRepository) {}

  async summary(organizationId: bigint, scope: DataScope): Promise<FinanceSummary> {
    const today = todayUtc();
    const months = lastMonths(today, CHART_MONTHS);
    const thisMonth = monthRange(months[months.length - 1]!).from;
    const [totals, monthRows, open] = await Promise.all([
      this.repo.totals(organizationId, scope, thisMonth),
      this.repo.monthRows(organizationId, scope, monthRange(months[0]!).from),
      this.repo.openBalances(organizationId, scope),
    ]);
    const buckets = aging(open, today);
    return {
      waiting: str(totals.waiting),
      received: str(totals.received),
      received_month: str(totals.receivedMonth),
      outstanding: str(totals.outstanding),
      months: monthBars(months, monthRows).map((b) => ({
        month: b.month,
        received: b.received.toString(),
        pending: b.pending.toString(),
      })),
      aging: Object.fromEntries(Object.entries(buckets).map(([k, v]) => [k, v.toString()])) as FinanceSummary['aging'],
    };
  }

  async exportXlsx(organizationId: bigint, scope: DataScope, query: ExportPaymentsQuery): Promise<XlsxExport> {
    const { sort, order, ...filters } = query;
    const { rows } = await this.repo.list(organizationId, scope, filters, { sort, order, limit: EXPORT_LIMIT, offset: 0 });
    const views = await toPaymentViews(organizationId, rows);
    return {
      filename: `payments-${isoDate(new Date())}.xlsx`,
      sheets: [
        {
          name: 'ການຊຳລະ',
          headers: [
            'ເລກການຊຳລະ',
            'ໜ່ວຍທຸລະກິດ',
            'TIN',
            'ພັນທະ',
            'ວິທີຊຳລະ',
            'ທະນາຄານ',
            'ເລກອ້າງອີງ',
            'ວັນຊຳລະ',
            'ຍອດ (₭)',
            'ສະຖານະ',
            'ເລກໃບຮັບ',
            'ວັນຢືນຢັນ',
          ],
          rows: views.map((p) => [
            p.code,
            p.company.name,
            p.company.tin,
            p.obligations.map((o) => o.code).join(', '),
            CHANNEL_LO[p.channel] ?? p.channel,
            p.bank,
            p.bank_reference,
            p.paid_date,
            BigInt(p.amount),
            PAYMENT_STATUS_LO[p.status as keyof typeof PAYMENT_STATUS_LO] ?? p.status,
            p.receipt_no,
            p.verified_at?.slice(0, 10) ?? null,
          ]),
          numFmts: { 8: '#,##0' },
        },
      ],
    };
  }
}

export const financeReportService = new FinanceReportService();
