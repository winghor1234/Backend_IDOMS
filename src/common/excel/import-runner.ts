import type {
  CommitItem,
  ImportPreview,
  ImportResult,
  PreviewRow,
  RawRow,
  RowCommit,
  RowDecision,
} from './types';

/**
 * Generic import orchestration shared across modules. Owns the module-agnostic parts — intra-file
 * duplicate detection on a key, per-row status tallying, and the preview/result envelope — while a
 * module injects its own per-row `evaluate` (preview) / `apply` (commit) logic. Pure with respect
 * to the DB: the module's closures capture whatever they preloaded.
 */

const DUPLICATE_IN_FILE = 'Duplicate of an earlier row in the file';
/**
 * Coded so every importer stops rendering this one sentence in English. Set here rather
 * than by the modules because the runner is what raises it — no module can override the code
 * without overriding `duplicateMessage` too, and none does.
 */
const DUPLICATE_IN_FILE_CODE = 'duplicateInFile';

export interface PreviewOptions<T extends { row_number: number } = RawRow> {
  /** Stable dedup key for a row (e.g. its lowercased code), or null when the row has no key. */
  keyOf: (row: T) => string | null;
  /** Module decision for a non-duplicate row. */
  evaluate: (row: T) => RowDecision;
  duplicateMessage?: string;
}

/**
 * Dry-run: decide CREATE / UPDATE / ERROR for every row. A row whose key was already seen earlier
 * in the file is flagged ERROR (duplicate) without calling `evaluate`. Pure.
 *
 * Generic over the row type for the same reason {@link runCommit} is — a module whose rows carry
 * nested data (e.g. a member's branch list) previews through this one path.
 *
 * A preview is the ONLY place that sees the whole file at once. A client that commits in chunks
 * loses intra-file duplicate detection (each request dedups only within itself), so previewing the
 * whole file up front is what keeps duplicates catchable before anything is written.
 */
export function runPreview<T extends { row_number: number } = RawRow>(
  rows: T[],
  opts: PreviewOptions<T>,
): ImportPreview<T> {
  const duplicateMessage = opts.duplicateMessage ?? DUPLICATE_IN_FILE;
  const seen = new Set<string>();
  const out: PreviewRow<T>[] = rows.map((row) => {
    const key = opts.keyOf(row);
    let decision: RowDecision;
    if (key !== null && seen.has(key)) {
      decision = { status: 'ERROR', message: duplicateMessage, code: DUPLICATE_IN_FILE_CODE };
    } else {
      if (key !== null) seen.add(key);
      decision = opts.evaluate(row);
    }
    // Enumerated rather than spread: a decision may carry module-private extras (a module may
    // hand back its parsed row) that have no business on the wire. Anything a client needs must
    // be listed.
    return {
      ...row,
      status: decision.status,
      message: decision.message,
      field: decision.field,
      code: decision.code,
      detail: decision.detail,
    };
  });
  return {
    rows: out,
    summary: {
      total: out.length,
      create_count: out.filter((r) => r.status === 'CREATE').length,
      update_count: out.filter((r) => r.status === 'UPDATE').length,
      error_count: out.filter((r) => r.status === 'ERROR').length,
    },
  };
}

export interface CommitOptions<T extends { row_number: number } = RawRow> {
  keyOf: (row: T) => string | null;
  /** Module create/update for a non-duplicate row. */
  apply: (row: T) => Promise<RowCommit>;
  duplicateMessage?: string;
}

/**
 * Commit: apply each row in order. Intra-file duplicates are FAILed without calling `apply` (they
 * showed as ERROR in the preview). Sequential so per-row writes stay ordered and independent.
 *
 * Generic over the row type so a module whose rows carry structured (nested) data rather than flat
 * string cells can run through the same orchestration; `RawRow` (the default) satisfies the
 * `{ row_number }` constraint, so existing callers are unchanged.
 */
export async function runCommit<T extends { row_number: number } = RawRow>(
  rows: T[],
  opts: CommitOptions<T>,
): Promise<ImportResult> {
  const duplicateMessage = opts.duplicateMessage ?? DUPLICATE_IN_FILE;
  const seen = new Set<string>();
  const items: CommitItem[] = [];
  for (const row of rows) {
    const key = opts.keyOf(row);
    if (key !== null && seen.has(key)) {
      items.push({
        row_number: row.row_number,
        key,
        status: 'FAILED',
        message: duplicateMessage,
        code: DUPLICATE_IN_FILE_CODE,
      });
      continue;
    }
    if (key !== null) seen.add(key);
    const result = await opts.apply(row);
    // Enumerated for the same reason `runPreview` enumerates: a module's `apply` may return extras
    // that have no business on the wire. Anything a client needs must be listed.
    items.push({
      row_number: row.row_number,
      key,
      status: result.status,
      message: result.message,
      field: result.field,
      code: result.code,
      detail: result.detail,
    });
  }
  return {
    created_count: items.filter((i) => i.status === 'CREATED').length,
    updated_count: items.filter((i) => i.status === 'UPDATED').length,
    failed_count: items.filter((i) => i.status === 'FAILED').length,
    total: items.length,
    items,
  };
}
