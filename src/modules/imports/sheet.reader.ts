import { readFile } from 'node:fs/promises';
import ExcelJS from 'exceljs';
import { ImportFileError } from '@/common/errors';
import { clip, dmy, isBlankRow, MAX_ROWS, parseCsv } from '@/modules/imports/import.rules';

/** The non-blank rows of the first sheet, as text, with their sheet row numbers. */
export interface SheetRows {
  sheet: string | null;
  rows: { row_no: number; cells: string[] }[];
}

/** An exceljs cell value as the text the user sees (dates as dd/mm/yyyy, formulas as their result). */
export function cellText(v: ExcelJS.CellValue): string {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) return dmy(v);
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (typeof v === 'string') return v;
  if ('richText' in v) return v.richText.map((t) => t.text).join('');
  if ('result' in v) return cellText((v.result ?? null) as ExcelJS.CellValue);
  if ('text' in v) return String(v.text);
  return '';
}

/** Wider sheets are cut: no import type uses more than a handful of columns. */
const MAX_COLUMNS = 60;

const fail = (reason: 'EMPTY' | 'UNREADABLE' | 'NO_SHEET' | 'TOO_MANY_ROWS', message: string) => new ImportFileError(message, { reason });

async function readXlsx(path: string): Promise<SheetRows> {
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.readFile(path);
  } catch {
    throw fail('UNREADABLE', 'The file could not be read as an Excel workbook');
  }
  const ws = wb.worksheets[0];
  if (!ws) throw fail('NO_SHEET', 'The workbook has no sheet');
  const rows: SheetRows['rows'] = [];
  ws.eachRow({ includeEmpty: false }, (row, rowNo) => {
    // exceljs row.values is 1-based with a hole at 0.
    const values = Array.isArray(row.values) ? row.values.slice(1) : [];
    const cells = Array.from(values, (v) => clip(cellText((v ?? null) as ExcelJS.CellValue)));
    if (!isBlankRow(cells)) rows.push({ row_no: rowNo, cells });
  });
  return { sheet: ws.name, rows };
}

async function readCsv(path: string): Promise<SheetRows> {
  const rows = parseCsv(await readFile(path, 'utf8'))
    .map((cells, i) => ({ row_no: i + 1, cells: cells.map(clip) }))
    .filter((r) => !isBlankRow(r.cells));
  return { sheet: null, rows };
}

/** Reads `.xlsx` / `.csv`; refuses an empty file or one over the row limit (+1 for the header). */
export async function readSheet(path: string, fileName: string): Promise<SheetRows> {
  const sheet = fileName.toLowerCase().endsWith('.csv') ? await readCsv(path) : await readXlsx(path);
  if (!sheet.rows.length) throw fail('EMPTY', 'The file has no rows');
  if (sheet.rows.length > MAX_ROWS + 1) throw fail('TOO_MANY_ROWS', `The file has more than ${MAX_ROWS} rows`);
  const width = Math.min(MAX_COLUMNS, Math.max(...sheet.rows.map((r) => r.cells.length)));
  for (const r of sheet.rows) {
    r.cells = r.cells.slice(0, width);
    while (r.cells.length < width) r.cells.push('');
  }
  return sheet;
}
