import type { ImportRowAction } from '@/generated/prisma/client';
import { type DataScope, inScope } from '@/common/access/data-scope';
import { inFileRepeats, type MatchCard, type RowData, type RowError } from '@/modules/imports/import.rules';

/** One row as checked: its problems, the existing record it repeats and the values the commit writes. */
export interface Checked<T> {
  errors: RowError[];
  duplicate_of: bigint | null;
  match: MatchCard | null;
  /** Resolved values (ids, parsed dates / amounts) — only set when the row has no errors. */
  value: T | null;
}

export interface CommitRow<T> {
  value: T;
  action: ImportRowAction;
  duplicate_of: bigint | null;
}

export interface CommitContext {
  organizationId: bigint;
  userId: bigint;
  /** The uploaded file — a payment import attaches it as the slip. */
  fileId: bigint;
}

export interface CommitResult {
  outcome: 'CREATED' | 'UPDATED';
  id: bigint;
}

/** A row's values by field: `rowData` fills every field of the type, so each key is present. */
export type Data<K extends string> = Record<K, string>;
export const dataOf = <K extends string>(d: RowData) => d as Data<K>;

/**
 * What an import type plugs in. `check` reads everything it needs for the whole file at once;
 * `commit` writes ONE row through the owning module's service (its own transaction and rules).
 */
export interface ImportHandler<T> {
  /** `scope` = the branch data scope of the person who started the import. */
  check(organizationId: bigint, rows: readonly { row_no: number; data: RowData }[], scope: DataScope): Promise<Checked<T>[]>;
  commit(ctx: CommitContext, row: CommitRow<T>): Promise<CommitResult>;
}

/** "ໜ່ວຍທຸລະກິດນີ້ຢູ່ສາຂາອື່ນ" (the hint names the branch) — null when the business is in scope. */
export function otherBranch(
  scope: DataScope,
  field: string,
  company: { branch_id: bigint | null; branch: { name: string } | null },
): RowError | null {
  return inScope(scope, company.branch_id) ? null : { field, code: 'OTHER_BRANCH', hint: company.branch?.name ?? '' };
}

export const bad = <T>(errors: RowError[]): Checked<T> => ({ errors, duplicate_of: null, match: null, value: null });

/**
 * "ຊ້ຳກັບແຖວ N": among the rows that could be written (no other problem), a later one repeating a
 * key fails. Rows already wrong never block a good one below them.
 */
export function markRepeats<T>(
  checked: Checked<T>[],
  rowNos: readonly number[],
  field: string,
  keyOf: (c: Checked<T>, i: number) => string | null,
): Checked<T>[] {
  const repeats = inFileRepeats(
    checked.map((c, i) => (c.errors.length ? null : keyOf(c, i))),
    rowNos,
  );
  return checked.map((c, i) => {
    const first = repeats.get(i);
    return first === undefined ? c : bad([{ field, code: 'DUP_IN_FILE', hint: String(first) }]);
  });
}
