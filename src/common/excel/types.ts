/**
 * Generic import types shared by every module with a spreadsheet import. The `.xlsx` is parsed and
 * templated in the browser; a module posts JSON rows and adapts its per-row validation to the import runner.
 */

/** One parsed data row: its true sheet row number + trimmed string cell values keyed by column key. */
export interface RawRow {
  row_number: number;
  values: Record<string, string>;
}

/** Preview decision for a single row (dry-run) — what the commit would do. */
export type PreviewAction = 'CREATE' | 'UPDATE' | 'ERROR';

export interface RowDecision {
  status: PreviewAction;
  message?: string;
  /**
   * Which column the message is about, when it is about one.
   *
   * The review grid renders a rejection under the input it names instead of as a banner over the
   * whole card — the operator was otherwise told `branch 'Riverside' was not found` and left to
   * work out which of nine fields to touch. It also decides, per field, whether an edit has made
   * the rejection stale: change the cell the server complained about and the complaint no longer
   * describes the row.
   *
   * Optional, and only the modules that set it get either behaviour; a decision without one is
   * treated exactly as it was before this existed.
   */
  field?: string;
  /**
   * Stable identifier for the message, so the client can translate it. The backend has no i18n, so
   * `message` is English regardless of the operator's language; a client that recognises the code
   * renders its own copy and falls back to `message` when it does not.
   */
  code?: string;
  /**
   * Module-specific facts the client shows next to the row — e.g. the name of the existing product
   * an UPDATE resolved to, or how many variants a replace would remove. Free-form on purpose: the
   * runner only passes it through, and a module that needs none simply omits it. Also carries the
   * offending value (`value`) for a coded message's interpolation.
   */
  detail?: Record<string, string | null>;
}

/**
 * A previewed row: the module's own row shape plus the decision. Generic over the row type for the
 * same reason {@link RowCommit}'s runner is — a module whose rows carry nested data (line
 * items) rather than flat string cells still previews through one code path.
 */
export type PreviewRow<T extends { row_number: number } = RawRow> = T & {
  status: PreviewAction;
  message?: string;
  field?: string;
  code?: string;
  detail?: Record<string, string | null>;
};

export interface PreviewSummary {
  total: number;
  create_count: number;
  update_count: number;
  error_count: number;
}

export interface ImportPreview<T extends { row_number: number } = RawRow> {
  rows: PreviewRow<T>[];
  summary: PreviewSummary;
}

/** Commit outcome for a single row. */
export type CommitStatus = 'CREATED' | 'UPDATED' | 'FAILED';

/**
 * `field`, `code` and `detail` mean exactly what they mean on {@link RowDecision} — see the docs
 * there. They are carried here too because a preview cannot catch everything: a unique constraint
 * only fires on the write, and an image only fails to download once it is fetched. Without them the
 * result screen is the one place an operator is still shown untranslated English.
 *
 * All three are optional, and the runner only passes them through. A module that sets none
 * serialises exactly as it did before this existed.
 */
export interface RowCommit {
  status: CommitStatus;
  message?: string;
  field?: string;
  code?: string;
  detail?: Record<string, string | null>;
}

export interface CommitItem {
  row_number: number;
  key: string | null;
  status: CommitStatus;
  message?: string;
  field?: string;
  code?: string;
  detail?: Record<string, string | null>;
}

export interface ImportResult {
  created_count: number;
  updated_count: number;
  failed_count: number;
  total: number;
  items: CommitItem[];
}
