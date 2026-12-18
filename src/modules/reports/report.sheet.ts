import type { ReportKind } from '@/generated/prisma/client';
import { SECTOR_LO } from '@/common/locale/lao-labels';
import type { XlsxCell, XlsxExport } from '@/common/utils/xlsx';
import { type Compliance, escalated, percent, rowsFor } from '@/modules/reports/report.rules';
import type { ReportRow } from '@/modules/reports/report.types';

export const KIND_LO: Record<ReportKind, string> = {
  BUSINESS: 'ລາຍງານໜ່ວຍທຸລະກິດ',
  OBLIGATION: 'ລາຍງານພັນທະ',
  PAYMENT: 'ລາຍງານການຊຳລະ',
  COMPLIANCE: 'ລາຍງານການປະຕິບັດຕາມ',
  AUDIT: 'ລາຍງານການກວດສອບ',
  OVERDUE: 'ລາຍງານເກີນກຳນົດ',
  NOTIFICATION: 'ລາຍງານການແຈ້ງເຕືອນ',
};

const COMPLIANCE_LO: Record<Compliance, string> = {
  OK: 'ປະຕິບັດຕາມ',
  PARTIAL: 'ປະຕິບັດບາງສ່ວນ',
  NON: 'ບໍ່ປະຕິບັດຕາມ',
  WAIT: 'ລໍຖ້າປະເມີນ',
};

const MONEY = '#,##0';
const n = (v: string) => Number(v);
const score = (r: ReportRow) => (r.score === null ? '' : r.score);

/** The kind's own columns after the common ones: header, value, and whether it is money. */
type Column = [header: string, value: (r: ReportRow) => XlsxCell, money?: boolean];
const COLUMNS: Record<ReportKind, Column[]> = {
  BUSINESS: [
    ['ຄະແນນ (%)', score],
    ['ຍອດຄ້າງ', (r) => n(r.owed), true],
    ['ການປະຕິບັດຕາມ', (r) => COMPLIANCE_LO[r.compliance]],
  ],
  OBLIGATION: [
    ['ຮຽກເກັບ', (r) => n(r.billed), true],
    ['ໄດ້ຮັບແລ້ວ', (r) => n(r.paid), true],
    ['ລໍຖ້າຢືນຢັນ', (r) => n(r.pending), true],
    ['ຍັງຄ້າງ', (r) => n(r.owed), true],
    ['ທວງແລ້ວ (ຄັ້ງ)', (r) => r.chased],
  ],
  PAYMENT: [
    ['ຢືນຢັນແລ້ວ', (r) => n(r.verified), true],
    ['ລໍຢືນຢັນ', (r) => n(r.verifying), true],
    ['ອັດຕາເກັບໄດ້ (%)', (r) => percent(BigInt(r.verified), BigInt(r.billed))],
    ['ທະນາຄານຫຼັກ', (r) => r.main_bank ?? ''],
  ],
  COMPLIANCE: [
    ['ຄະແນນ (%)', score],
    ['ການປະຕິບັດຕາມ', (r) => COMPLIANCE_LO[r.compliance]],
  ],
  AUDIT: [
    ['ວັນກວດ', () => ''],
    ['ຂໍ້ຄົ້ນພົບ', () => ''],
    ['ຄະແນນ (%)', score],
    ['ຜົນ', (r) => COMPLIANCE_LO[r.compliance]],
  ],
  OVERDUE: [
    ['ຍອດເກີນກຳນົດ', (r) => n(r.overdue), true],
    ['ມື້ເກີນ', (r) => r.overdue_days],
    ['ທວງແລ້ວ (ຄັ້ງ)', (r) => r.chased],
    ['ລະດັບ', (r) => (escalated(r.overdue_days) ? 'ທວງຂັ້ນສູງ' : 'ກຳລັງທວງ')],
  ],
  NOTIFICATION: [
    ['ສົ່ງທັງໝົດ', (r) => r.sent],
    ['ບໍ່ສຳເລັດ', (r) => r.failed],
    ['ອັດຕາສຳເລັດ (%)', (r) => percent(r.sent - r.failed, r.sent)],
    ['ຊ່ອງທາງ', (r) => r.channels.join(' + ')],
  ],
};

const COMMON = ['ລະຫັດ', 'ໜ່ວຍທຸລະກິດ', 'ບໍລິສັດ', 'TIN', 'ຂະແໜງການ', 'ແຂວງ', 'ເມືອງ'];
const commonOf = (r: ReportRow): XlsxCell[] => [r.code, r.name, r.company, r.tin, SECTOR_LO[r.sector] ?? r.sector, r.province ?? '', r.district ?? ''];

/** Money columns add up; the others are left empty on the "ລວມ" line. */
function totalLine(columns: Column[], rows: ReportRow[]): XlsxCell[] {
  const sums = columns.map(([, value, money]) => (money ? rows.reduce((a, r) => a + Number(value(r) ?? 0), 0) : ''));
  return [`ລວມ ${rows.length}`, '', '', '', '', '', '', ...sums];
}

/** The report as one Excel sheet: the filter line, the rows and (optionally) the total line. */
export function reportSheet(kind: ReportKind, all: ReportRow[], o: { fileName: string; filterLabel: string; summary: boolean }): XlsxExport {
  const columns = COLUMNS[kind];
  const rows = rowsFor(kind, all);
  const moneyAt = Object.fromEntries(columns.flatMap(([, , money], i) => (money ? [[COMMON.length + i, MONEY]] : [])));
  return {
    filename: o.fileName,
    sheets: [
      {
        name: KIND_LO[kind],
        headers: [...COMMON, ...columns.map(([h]) => h)],
        rows: [
          ...rows.map((r) => [...commonOf(r), ...columns.map(([, value]) => value(r))]),
          ...(o.summary ? [totalLine(columns, rows)] : []),
          [],
          [o.filterLabel],
        ],
        numFmts: moneyAt,
      },
    ],
  };
}

export const reportRowCount = (kind: ReportKind, rows: ReportRow[]): number => rowsFor(kind, rows).length;
