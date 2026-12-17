import type { ImportResult, ImportRowAction, ImportRowOutcome, ImportStatus, ImportType } from '@/generated/prisma/client';
import type { MatchCard, Mapping, RowData, RowError } from '@/modules/imports/import.rules';

export interface FieldView {
  key: string;
  required: boolean;
}

/** One line of the history / "ການນຳເຂົ້າຫຼ້າສຸດ". */
export interface JobListItem {
  id: bigint;
  code: string;
  type: ImportType;
  file_name: string;
  status: ImportStatus;
  result: ImportResult | null;
  total_rows: number;
  imported_rows: number;
  created_rows: number;
  updated_rows: number;
  skipped_rows: number;
  failed_rows: number;
  created_by: string | null;
  created_at: string;
  imported_at: string | null;
}

/** The wizard's job: file, mapping, counts and — while / after importing — the progress. */
export interface JobView extends JobListItem {
  file_size: number;
  sheet_name: string | null;
  header_row: boolean;
  first_row_no: number;
  headers: string[];
  mapping: Mapping;
  fields: FieldView[];
  /** The first rows of the sheet (header included) for "ເບິ່ງຕົວຢ່າງ". */
  preview: { row_no: number; cells: string[] }[];
  counts: { total: number; valid: number; invalid: number; duplicate: number };
  /** "ສ້າງໃໝ່ · ປັບປຸງ · ຂ້າມ" with the current choices. */
  plan: { create: number; update: number; skip: number };
  processed_rows: number;
  /** Only the person who started an import may change or run it. */
  mine: boolean;
}

export interface RowItem {
  id: bigint;
  row_no: number;
  data: RowData;
  cells: string[];
  errors: RowError[];
  fixed: boolean;
  ignored: boolean;
  duplicate_of: bigint | null;
  match: MatchCard | null;
  action: ImportRowAction;
  outcome: ImportRowOutcome | null;
  commit_error: string | null;
}

export interface TypeCard {
  type: ImportType;
  last: { code: string; at: string } | null;
  can_run: boolean;
  /** Keys of the columns the file must have ("ຖັນບັງຄັບ"). */
  required: string[];
}

export interface ImportSummary {
  types: TypeCard[];
  month: { files: number; imported_rows: number; total_rows: number };
  recent: JobListItem[];
}
