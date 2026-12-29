import { z } from 'zod';
import type { Frequency, ImportResult, ImportRowAction } from '@/generated/prisma/client';
import { addressProblem } from '@/modules/messaging/messaging.rules';
import type { FieldDef } from '@/modules/imports/import.fields';

/** Design limits: .xlsx / .csv, ≤10 MB, ≤5,000 data rows. */
export const MAX_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_ROWS = 5000;
export const PREVIEW_ROWS = 6;
const MAX_CELL = 500;

export const ERROR_CODES = [
  'REQUIRED',
  'TOO_LONG',
  'BAD_TIN',
  'BAD_SECTOR',
  'NO_PROVINCE',
  'NO_DISTRICT',
  'BAD_PHONE',
  'BAD_EMAIL',
  'DUP_IN_FILE',
  'BAD_NUMBER',
  'BAD_DATE',
  'FUTURE_DATE',
  'BAD_BANK',
  'NO_OBLIGATION',
  'TIN_MISMATCH',
  'NOT_PAYABLE',
  'PENDING_REQUEST',
  'OVER_BALANCE',
  'NO_COMPANY',
  'MANY_PROJECTS',
  'NO_PROJECT',
  'PROJECT_NOT_ACTIVE',
  'BAD_YEAR',
  'BAD_CYCLE',
  'CYCLE_MISMATCH',
  'PERIOD_MISMATCH',
  'DUE_BEFORE_START',
  'NO_AMOUNT',
  'OTHER_BRANCH',
  'ANCHORED_CYCLES',
] as const;
export type ImportErrorCode = (typeof ERROR_CODES)[number];

/** Commit error of a row whose matched record changed after the user's check — it is not written. */
export const CHANGED_SINCE_CHECK = 'CHANGED_SINCE_CHECK';

/** One problem of a row: which field, why (a code the UI translates) and a suggested value. */
export interface RowError {
  field: string;
  code: ImportErrorCode;
  hint?: string;
}

export type RowData = Record<string, string>;
export type Mapping = Record<string, number | null>;

// ─── Reading cells ───────────────────────────────────────────────────────────

/** Cells are kept as trimmed text, capped so one odd cell cannot bloat a row. */
export const clip = (s: string): string => s.trim().slice(0, MAX_CELL);

export const isBlankRow = (cells: readonly string[]): boolean => cells.every((c) => !c.trim());

/** RFC 4180 CSV (quotes, doubled quotes, CRLF) — comma separated, UTF-8 with or without BOM. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const src = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (cell || row.length) rows.push([...row, cell]);
  return rows;
}

// ─── Column mapping ──────────────────────────────────────────────────────────

export const normalizeHeader = (s: string): string =>
  s.normalize('NFC').toLowerCase().replace(/[*:.()]/g, ' ').replace(/\s+/g, ' ').trim();

/**
 * "ຈັບຄູ່ອັດຕະໂນມັດຈາກຊື່ຫົວຖັນ": a header equal to the field's label or an alias. Without a header
 * row, columns are taken in the template's order. A column fills one field at most.
 */
export function autoMap(fields: readonly FieldDef[], headers: readonly string[], headerRow: boolean): Mapping {
  if (!headerRow) return Object.fromEntries(fields.map((f, i) => [f.key, i < headers.length ? i : null]));
  const names = headers.map(normalizeHeader);
  const used = new Set<number>();
  const out: Mapping = {};
  for (const f of fields) {
    const wanted = [f.label, f.key, ...f.aliases].map(normalizeHeader);
    const ix = names.findIndex((n, i) => !used.has(i) && n !== '' && wanted.includes(n));
    out[f.key] = ix >= 0 ? ix : null;
    if (ix >= 0) used.add(ix);
  }
  return out;
}

/** Required fields without a column ("ຍັງບໍ່ໄດ້ຈັບຄູ່ຖັນບັງຄັບ"). */
export const unmappedRequired = (fields: readonly FieldDef[], mapping: Mapping): string[] =>
  fields.filter((f) => f.required && (mapping[f.key] === null || mapping[f.key] === undefined)).map((f) => f.key);

/** A row's values by field: the mapped cell, unless the user typed a fix for it. */
export function rowData(fields: readonly FieldDef[], cells: readonly string[], mapping: Mapping, fixes: RowData | null): RowData {
  const out: RowData = {};
  for (const f of fields) {
    const ix = mapping[f.key];
    const cell = ix === null || ix === undefined ? '' : (cells[ix] ?? '');
    out[f.key] = clip(fixes?.[f.key] ?? cell);
  }
  return out;
}

// ─── Values ──────────────────────────────────────────────────────────────────

const utc = (y: number, m: number, d: number): Date | null => {
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d ? date : null;
};

/** `dd/mm/yyyy` (also `-` / `.`, one-digit day / month) or ISO `yyyy-mm-dd`; null when not a real date. */
export function parseDay(s: string): Date | null {
  const v = s.trim();
  const dmy = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(v);
  if (dmy) return utc(Number(dmy[3]), Number(dmy[2]), Number(dmy[1]));
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  return iso ? utc(Number(iso[1]), Number(iso[2]), Number(iso[3])) : null;
}

export const dmy = (d: Date): string =>
  `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${d.getUTCFullYear()}`;

/** Whole kip: `22,400,000`, `22 400 000` or `22400000` — no decimals, words or currency signs. */
export function parseAmount(s: string): bigint | null {
  const v = s.trim();
  if (!/^\d{1,3}([, ]\d{3})*$|^\d+$/.test(v)) return null;
  return BigInt(v.replace(/[, ]/g, ''));
}

export const parseYear = (s: string): number | null => {
  const n = /^\d{4}$/.test(s.trim()) ? Number(s.trim()) : NaN;
  return n >= 2000 && n <= 2100 ? n : null;
};

export type ReportCycle = { frequency: Frequency; index: number };

/** "ຮອບລາຍງານ": Q1–Q4, ປະຈຳປີ, or a month M1–M12 (for businesses that pay monthly). */
export function parseCycle(s: string): ReportCycle | null {
  const v = s.trim().toUpperCase().replace(/\s+/g, '');
  const q = /^Q([1-4])$/.exec(v);
  if (q) return { frequency: 'QUARTERLY', index: Number(q[1]) };
  const m = /^(?:M|ເດືອນ)(\d{1,2})$/.exec(v);
  if (m && Number(m[1]) >= 1 && Number(m[1]) <= 12) return { frequency: 'MONTHLY', index: Number(m[1]) };
  return ['ປະຈຳປີ', 'ປີ', 'Y', 'YEAR', 'YEARLY', 'ANNUAL'].includes(v) ? { frequency: 'YEARLY', index: 1 } : null;
}

/** First and last day of a cycle of `year`. */
export function cycleRange(year: number, c: ReportCycle): { start: Date; end: Date } {
  const months = c.frequency === 'YEARLY' ? 12 : c.frequency === 'QUARTERLY' ? 3 : 1;
  const firstMonth = (c.index - 1) * months;
  return { start: new Date(Date.UTC(year, firstMonth, 1)), end: new Date(Date.UTC(year, firstMonth + months, 0)) };
}

export const cycleLabel = (c: ReportCycle): string =>
  c.frequency === 'YEARLY' ? 'ປະຈຳປີ' : c.frequency === 'QUARTERLY' ? `Q${c.index}` : `M${c.index}`;

/** Same characters as the registration form's TIN. */
export const TIN_RE = /^[0-9A-Za-z\- ]{3,32}$/;
export const sameTin = (a: string, b: string): boolean => a.replace(/\s/g, '') === b.replace(/\s/g, '');

export const phoneOk = (s: string): boolean => !s.trim() || addressProblem('SMS', s) === null;
export const emailOk = (s: string): boolean => !s.trim() || z.email().safeParse(s.trim()).success;

/** Lao or English sector names (and the code) → the enum value. */
export function matchSector(s: string, labels: Record<string, string>): string | null {
  const v = normalizeHeader(s);
  const hit = Object.entries(labels).find(([code, lo]) => normalizeHeader(lo) === v || code.toLowerCase() === v);
  return hit ? hit[0] : null;
}

/** Bank cell → bank code: `BCEL`, `LDB`, `ST BANK` / `ST_BANK`, `JDB`. */
export function matchBank(s: string, codes: readonly string[]): string | null {
  const v = s.trim().toUpperCase().replace(/[\s-]+/g, '_');
  return codes.includes(v) ? v : null;
}

/** Required / too-long checks shared by every type. */
export function basicErrors(fields: readonly FieldDef[], data: RowData, maxLen: Record<string, number> = {}): RowError[] {
  const out: RowError[] = [];
  for (const f of fields) {
    const v = data[f.key] ?? '';
    if (f.required && !v) out.push({ field: f.key, code: 'REQUIRED' });
    else if (v.length > (maxLen[f.key] ?? Infinity)) out.push({ field: f.key, code: 'TOO_LONG' });
  }
  return out;
}

/**
 * Rows repeating a key already used higher up the file ("ຊ້ຳກັບແຖວ N") → index → that row's number.
 * Empty keys never clash.
 */
export function inFileRepeats(keys: readonly (string | null)[], rowNos: readonly number[]): Map<number, number> {
  const first = new Map<string, number>();
  const out = new Map<number, number>();
  keys.forEach((k, i) => {
    if (!k) return;
    const seen = first.get(k);
    if (seen === undefined) first.set(k, rowNos[i] ?? i);
    else out.set(i, seen);
  });
  return out;
}

// ─── Row and job states ──────────────────────────────────────────────────────

export interface RowState {
  errors: RowError[] | null;
  duplicate_of: bigint | null;
  action: ImportRowAction;
}

export type RowKind = 'invalid' | 'duplicate' | 'valid';
export const kindOf = (r: Pick<RowState, 'errors' | 'duplicate_of'>): RowKind =>
  r.errors?.length ? 'invalid' : r.duplicate_of !== null ? 'duplicate' : 'valid';

/** "ພ້ອມນຳເຂົ້າ / ຜິດພາດ / ຊ້ຳ". */
export function countKinds(rows: readonly Pick<RowState, 'errors' | 'duplicate_of'>[]) {
  const c = { valid: 0, invalid: 0, duplicate: 0 };
  for (const r of rows) c[kindOf(r)]++;
  return c;
}

/** What the commit will do with a row ("ສ້າງໃໝ່ · ປັບປຸງ · ຂ້າມ"). */
export function planOf(r: RowState): 'create' | 'update' | 'skip' {
  if (r.errors?.length) return 'skip';
  if (r.duplicate_of === null) return 'create';
  return r.action === 'UPDATE' ? 'update' : r.action === 'CREATE' ? 'create' : 'skip';
}

/** ສຳເລັດ (everything written) / ສຳເລັດບາງສ່ວນ / ບໍ່ສຳເລັດ (nothing written). */
export function resultOf(written: number, total: number): ImportResult {
  if (written === 0) return 'FAILED';
  return written === total ? 'DONE' : 'PARTIAL';
}

/** The new values that differ from the old ones are highlighted on the duplicate card. */
export type Pair = [label: string, value: string];
export interface MatchCard {
  title: string;
  key: string;
  old: Pair[];
  new: Pair[];
  can_update: boolean;
  can_create: boolean;
  /** Why "ປັບປຸງ" is not offered (a code the UI translates). */
  update_block?: string;
}

// ─── Places ──────────────────────────────────────────────────────────────────

export interface PlaceArea {
  id: bigint;
  level: 'PROVINCE' | 'DISTRICT' | 'VILLAGE';
  parent_id: bigint | null;
  name_lo: string;
  name_en: string | null;
}

/** Province / district by Lao or English name ("ບໍ່ພົບແຂວງນີ້ໃນທະບຽນພູມສາດ"). */
export function placeIndex(areas: readonly PlaceArea[]) {
  const key = (parent: bigint | null, name: string) => `${parent ?? ''}|${normalizeHeader(name)}`;
  const map = new Map<string, PlaceArea>();
  for (const a of areas) {
    const parent = a.level === 'PROVINCE' ? null : a.parent_id;
    map.set(key(parent, a.name_lo), a);
    if (a.name_en) map.set(key(parent, a.name_en), a);
  }
  return {
    province: (name: string) => {
      const a = map.get(key(null, name));
      return a?.level === 'PROVINCE' ? a : null;
    },
    district: (provinceId: bigint, name: string) => map.get(key(provinceId, name)) ?? null,
  };
}

/** Whether a duplicate card allows this choice ("ຂ້າມ" always does). */
export const actionAllowed = (action: ImportRowAction, match: MatchCard | null): boolean =>
  action === 'SKIP' || (action === 'UPDATE' ? !!match?.can_update : !!match?.can_create);

/**
 * The choice a row keeps after a new check: a new row is created; a duplicate keeps what the user
 * picked if it still matches the same record and the choice is still offered — else "ຂ້າມ" (default).
 */
export function keptAction(
  before: { duplicate_of: bigint | null; action: ImportRowAction },
  now: { duplicate_of: bigint | null; match: MatchCard | null },
): ImportRowAction {
  if (now.duplicate_of === null) return 'CREATE';
  const same = before.duplicate_of !== null && before.duplicate_of === now.duplicate_of;
  return same && actionAllowed(before.action, now.match) ? before.action : 'SKIP';
}
