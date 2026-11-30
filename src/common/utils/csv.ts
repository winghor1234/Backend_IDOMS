import type { Response } from 'express';

/**
 * CSV serialization for export endpoints.
 *
 * Services build a `CsvExport` descriptor; the controller hands it to `sendCsv`. That
 * split keeps the transport out of the service so the row-building stays unit-testable
 * without an Express `Response`.
 */

/** CSV export descriptor — the controller turns this into a `text/csv` response. */
export interface CsvExport {
  filename: string;
  headers: string[];
  rows: (string | number | bigint)[][];
  /** Prepend a UTF-8 BOM (`﻿`) so Excel — especially on Windows — detects the encoding
   *  correctly instead of guessing a local codepage and rendering non-ASCII text (Lao script,
   *  in this app) as mojibake. Off by default: every EXISTING export's bytes must stay
   *  unchanged unless a caller opts in. */
  bom?: boolean;
  /** Prefix a STRING cell that starts with `=`, `+`, `-`, `@`, a tab, or a carriage return with
   *  a leading apostrophe — the standard OWASP CSV-injection mitigation, so a free-text field
   *  written by a staff member or customer (a note, a reason) can never
   *  be interpreted as a formula when the file is opened in Excel or Sheets. Never applied to a
   *  number/bigint cell (a negative amount is not a formula trigger). Off by default for the
   *  same byte-stability reason as {@link bom}. */
  neutralizeFormulas?: boolean;
  /** Report-info rows written BEFORE the header row (report, period, scope, currency, notes …),
   *  followed by one blank line. A CSV cannot carry a second sheet, so this is where a report that
   *  has metadata puts it. Cells follow {@link neutralizeFormulas} like any other. Off by default:
   *  every EXISTING export's bytes stay unchanged. */
  preamble?: (string | number | bigint)[][];
}

/** Leading characters Excel/Sheets treat as a formula opener when a cell is otherwise plain text. */
const FORMULA_TRIGGER_RE = /^[=+\-@\t\r]/;

/** Neutralize one cell per {@link CsvExport.neutralizeFormulas} — string cells only. */
function neutralizeFormula(v: string | number | bigint): string | number | bigint {
  return typeof v === 'string' && FORMULA_TRIGGER_RE.test(v) ? `'${v}` : v;
}

/**
 * Escape one CSV field per RFC-4180: wrap in quotes when it holds a comma, quote, or
 * newline, and double any embedded quote.
 *
 * Not `JSON.stringify` — that emits a backslash escape (`\"`), which Excel and Sheets
 * both read as a literal backslash, silently corrupting any field with a quote in it.
 *
 * `bigint` is accepted because entity ids are bigints and export rows carry them; `String()`
 * renders one as plain digits, with no `n` suffix.
 */
export function csvField(v: string | number | bigint | null | undefined): string {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
}

/** Serialize a `CsvExport` to RFC-4180 text (CRLF line endings). */
export function serializeCsv(csv: CsvExport): string {
  const clean = (rows: CsvExport['rows']) => (csv.neutralizeFormulas ? rows.map((row) => row.map(neutralizeFormula)) : rows);
  const preamble = csv.preamble?.length ? [...clean(csv.preamble), []] : [];
  const body = [...preamble, csv.headers, ...clean(csv.rows)].map((row) => row.map(csvField).join(',')).join('\r\n');
  return csv.bom ? `﻿${body}` : body;
}

/** Serialize + stream a CSV export as a browser download. */
export function sendCsv(res: Response, csv: CsvExport): void {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${csv.filename}"`);
  res.send(serializeCsv(csv));
}
