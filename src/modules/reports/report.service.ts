import type { XlsxExport } from '@/common/utils/xlsx';
import { type ReportRepository, type ReportRow, reportRepository } from '@/modules/reports/report.repository';
import {
  add,
  emptySplit,
  isChased,
  moneyOf,
  NO_KEY,
  REPORTED,
  type Split,
  sortGroups,
  split,
} from '@/modules/reports/report.rules';
import type { CollectionDetailQuery, CollectionQuery } from '@/modules/reports/report.schema';
import type { CollectionCompany, CollectionDetail, CollectionReport } from '@/modules/reports/report.types';

const isoDate = (d: Date): string => d.toISOString().slice(0, 10);
const toDate = (s?: string): Date | undefined => (s ? new Date(`${s}T00:00:00.000Z`) : undefined);
type GroupBy = 'sector' | 'province';

const keyOf = (r: ReportRow, by: GroupBy): string => (by === 'sector' ? r.project.sector : r.project.province || NO_KEY);
const otherOf = (r: ReportRow, by: GroupBy): string => (by === 'sector' ? r.project.province || NO_KEY : r.project.sector);

/** Lao labels for the Excel file (the screen translates codes itself). */
const SECTOR_LO: Record<string, string> = {
  ENERGY: 'ພະລັງງານ',
  MINING: 'ບໍ່ແຮ່',
  FACTORY: 'ໂຮງງານ',
  AGRICULTURE: 'ກະສິກຳ',
  OTHER: 'ອື່ນໆ',
};
const STATUS_LO: Record<string, string> = {
  NOTIFIED: 'ແຈ້ງແລ້ວ',
  COLLECTING: 'ກຳລັງທວງ',
  ESCALATED: 'ທວງຂັ້ນສູງ',
  OBJECTION: 'ຄັດຄ້ານ / ຂໍຜ່ອນຜັນ',
  VERIFYING: 'ລໍຖ້າຢືນຢັນເງິນ',
  CLOSED: 'ປິດແລ້ວ',
};
const label = (by: GroupBy, key: string): string =>
  key === NO_KEY ? 'ບໍ່ລະບຸ' : by === 'sector' ? (SECTOR_LO[key] ?? key) : key;

/**
 * ລາຍງານ — the prototype's `repV1` / `repV`: obligations whose notice is out (or settled),
 * grouped by the project's sector or province: companies, chased companies, total, received,
 * waiting for finance, still owed. Open a group to see each company and its obligations.
 */
export class ReportService {
  constructor(private readonly repo: ReportRepository = reportRepository) {}

  private async load(organizationId: bigint, from?: string, to?: string) {
    const rows = await this.repo.rows(organizationId, REPORTED, { from: toDate(from), to: toDate(to) });
    const chasedIds = await this.repo.chased(rows.map((r) => r.id));
    const chased = (r: ReportRow) => isChased(r.status, chasedIds.has(r.id.toString()));
    return { rows, chased };
  }

  async collection(organizationId: bigint, q: CollectionQuery): Promise<CollectionReport> {
    const { rows, chased } = await this.load(organizationId, q.from, q.to);
    const groups = new Map<string, Split & { key: string; cos: Set<string>; chs: Set<string>; n: number }>();
    const totals = emptySplit();
    const companies = new Set<string>();
    const paidCos = new Set<string>();
    const chasedCos = new Set<string>();

    for (const r of rows) {
      const key = keyOf(r, q.group);
      const g = groups.get(key) ?? { key, ...emptySplit(), cos: new Set(), chs: new Set(), n: 0 };
      groups.set(key, g);
      const s = split(r);
      add(g, s);
      add(totals, s);
      const co = r.project.company.id.toString();
      g.cos.add(co);
      g.n++;
      companies.add(co);
      if (r.status === 'CLOSED') paidCos.add(co);
      if (chased(r)) {
        g.chs.add(co);
        chasedCos.add(co);
      }
    }

    return {
      as_of: isoDate(new Date()),
      group: q.group,
      from: q.from ?? null,
      to: q.to ?? null,
      totals: {
        ...moneyOf(totals),
        companies: companies.size,
        groups: groups.size,
        obligations: rows.length,
        paid_companies: paidCos.size,
        chased_companies: chasedCos.size,
      },
      groups: sortGroups([...groups.values()]).map((g) => ({
        key: g.key,
        ...moneyOf(g),
        companies: g.cos.size,
        chased_companies: g.chs.size,
        obligations: g.n,
      })),
    };
  }

  async detail(organizationId: bigint, q: CollectionDetailQuery): Promise<CollectionDetail> {
    const { rows, chased } = await this.load(organizationId, q.from, q.to);
    const byCo = new Map<string, CollectionCompany & { _s: Split }>();
    const totals = emptySplit();
    for (const r of rows.filter((x) => keyOf(x, q.group) === q.key)) {
      const id = r.project.company.id.toString();
      const c =
        byCo.get(id) ??
        ({
          company: r.project.company,
          other: otherOf(r, q.group),
          chased: false,
          obligations: [],
          _s: emptySplit(),
          total: '0',
          paid: '0',
          pending: '0',
          outstanding: '0',
        } satisfies CollectionCompany & { _s: Split });
      byCo.set(id, c);
      const s = split(r);
      add(c._s, s);
      add(totals, s);
      c.chased ||= chased(r);
      const last = r.history[0];
      c.obligations.push({
        id: r.id,
        code: r.code,
        type: r.obligation_type.name,
        status: r.status,
        amount: r.amount.toString(),
        paid: r.paid_total.toString(),
        last_action: last?.action ?? null,
        last_at: last?.created_at.toISOString() ?? null,
      });
    }
    const list = [...byCo.values()].sort((a, b) => (b._s.total > a._s.total ? 1 : b._s.total < a._s.total ? -1 : 0));
    return {
      group: q.group,
      key: q.key,
      totals: { ...moneyOf(totals), companies: list.length, chased_companies: list.filter((c) => c.chased).length },
      companies: list.map(({ _s, ...c }) => ({ ...c, ...moneyOf(_s) })),
    };
  }

  /** The same report as an Excel file: a summary sheet per group, and every obligation. */
  async collectionXlsx(organizationId: bigint, q: CollectionQuery): Promise<XlsxExport> {
    const report = await this.collection(organizationId, q);
    const { rows, chased } = await this.load(organizationId, q.from, q.to);
    const n = (v: string | bigint) => Number(v);
    const money = { 4: '#,##0', 5: '#,##0', 6: '#,##0', 7: '#,##0' };
    const groupTitle = q.group === 'sector' ? 'ຂະແໜງການ' : 'ແຂວງ';
    const range = q.from || q.to ? `_${q.from ?? ''}_${q.to ?? ''}` : '';
    return {
      filename: `report-${q.group}-${report.as_of}${range}.xlsx`,
      sheets: [
        {
          name: `ສະຫຼຸບຕາມ${groupTitle}`,
          headers: [groupTitle, 'ບໍລິສັດ', 'ທວງແລ້ວ (ບໍລິສັດ)', 'ພັນທະ', 'ຍອດທັງໝົດ', 'ໄດ້ຮັບແລ້ວ', 'ລໍຖ້າຢືນຢັນ', 'ຍັງຄ້າງ'],
          rows: [
            ...report.groups.map((g) => [
              label(q.group, g.key),
              g.companies,
              g.chased_companies,
              g.obligations,
              n(g.total),
              n(g.paid),
              n(g.pending),
              n(g.outstanding),
            ]),
            [
              'ລວມ',
              report.totals.companies,
              report.totals.chased_companies,
              report.totals.obligations,
              n(report.totals.total),
              n(report.totals.paid),
              n(report.totals.pending),
              n(report.totals.outstanding),
            ],
          ],
          numFmts: money,
        },
        {
          name: 'ລາຍການພັນທະ',
          headers: [
            'ຂະແໜງການ',
            'ແຂວງ',
            'ບໍລິສັດ',
            'TIN',
            'ເລກທີພັນທະ',
            'ປະເພດ',
            'ສະຖານະ',
            'ວັນຄົບກຳນົດ',
            'ຍອດ',
            'ໄດ້ຮັບແລ້ວ',
            'ລໍຖ້າຢືນຢັນ',
            'ຍັງຄ້າງ',
            'ທວງແລ້ວ',
          ],
          rows: rows.map((r) => {
            const s = split(r);
            return [
              label('sector', r.project.sector),
              label('province', r.project.province || NO_KEY),
              r.project.company.name,
              r.project.company.tin,
              r.code,
              r.obligation_type.name,
              STATUS_LO[r.status] ?? r.status,
              isoDate(r.due_date),
              n(s.total),
              n(s.paid),
              n(s.pending),
              n(s.outstanding),
              chased(r) ? 'ແມ່ນ' : '',
            ];
          }),
          numFmts: { 8: '#,##0', 9: '#,##0', 10: '#,##0', 11: '#,##0' },
        },
      ],
    };
  }
}

export const reportService = new ReportService();
