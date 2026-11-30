import type { Response } from 'express';
import ExcelJS from 'exceljs';

/**
 * XLSX serialization for export endpoints — the multi-sheet / richer sibling of `csv.ts`.
 *
 * Same descriptor→transport split: a service builds an `XlsxExport` (pure data), the
 * controller hands it to `sendXlsx`. Row-building stays unit-testable without an Express
 * `Response`, and `buildWorkbook` returns a `Buffer` a test can open with the same lib.
 *
 * Use `.xlsx` for exports that want multiple sheets (e.g. a summary sheet + a per-day
 * sheet) or bold headers; keep `csv.ts` for flat single-table dumps. Both are SERVER-built
 * so the export enforces the same tenant / branch / self scope + entitlement as the screen.
 */

/** A single cell value. Money is an integer minor-unit `number`; ids are `bigint`. */
export type XlsxCell = string | number | bigint | null | undefined;

/** One worksheet in the workbook. */
export interface XlsxSheet {
  name: string;
  headers: string[];
  rows: XlsxCell[][];
  /** Excel number format per 0-indexed column (e.g. `{0: '#,##0'}` for a zero-decimal LAK
   *  column, `{2: '#,##0.00'}` for a 2dp column) — applied to every data cell in that column.
   *  A column not listed keeps exceljs's default "General" format. Optional: existing sheets
   *  built without this render exactly as before. */
  numFmts?: Record<number, string>;
}

/** XLSX export descriptor — the controller turns this into a spreadsheet download. */
export interface XlsxExport {
  filename: string;
  sheets: XlsxSheet[];
}

const XLSX_CONTENT_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/**
 * Coerce a cell to an exceljs-safe value. `bigint` (entity ids) renders as a STRING to
 * avoid the 2^53 precision loss a numeric coercion would risk — ids are shown, not summed.
 * Money already arrives as a `number`, so it stays numeric and Excel can total a column.
 */
function toCell(v: XlsxCell): string | number | null {
  if (v === null || v === undefined) return null;
  if (typeof v === 'bigint') return String(v);
  return v;
}

/** Excel worksheet names: ≤31 chars, may not contain []:*?/\, and must be non-empty. */
function sanitizeSheetName(name: string): string {
  const cleaned = name.replace(/[[\]:*?/\\]/g, ' ').trim().slice(0, 31);
  return cleaned || 'Sheet';
}

/** Build an in-memory workbook from the descriptor (no Response — stays unit-testable). */
export async function buildWorkbook(x: XlsxExport): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  // A workbook must have at least one sheet, or exceljs writes a file Excel refuses to open.
  const sheets = x.sheets.length ? x.sheets : [{ name: 'Sheet1', headers: [], rows: [] }];
  for (const sheet of sheets) {
    const ws = wb.addWorksheet(sanitizeSheetName(sheet.name));
    if (sheet.headers.length) {
      ws.addRow(sheet.headers).font = { bold: true };
      ws.views = [{ state: 'frozen', ySplit: 1 }]; // keep headers visible when scrolling
    }
    for (const row of sheet.rows) {
      const excelRow = ws.addRow(row.map(toCell));
      if (sheet.numFmts) {
        for (const [colIndex, fmt] of Object.entries(sheet.numFmts)) {
          excelRow.getCell(Number(colIndex) + 1).numFmt = fmt; // exceljs columns are 1-indexed
        }
      }
    }
  }
  const out = await wb.xlsx.writeBuffer();
  return Buffer.from(out);
}

/** Build + stream an xlsx export as a browser download. */
export async function sendXlsx(res: Response, x: XlsxExport): Promise<void> {
  const buf = await buildWorkbook(x);
  res.setHeader('Content-Type', XLSX_CONTENT_TYPE);
  res.setHeader('Content-Disposition', `attachment; filename="${x.filename}"`);
  res.send(buf);
}
