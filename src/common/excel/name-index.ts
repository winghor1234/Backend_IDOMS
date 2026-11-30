/**
 * Name→id index primitives shared by the Excel importers.
 *
 * A spreadsheet can only name a relation in words, so every importer needs the same thing: a
 * `Map<lowercased name, id>` built once per import and consulted per row. The rules that must be
 * identical everywhere live here — trim, lowercase, skip blanks, and **first match wins** — because
 * a row that resolves differently between preview and commit is the worst kind of import bug.
 *
 * Pure: no Prisma. The reads live in `OrgLookupRepository`.
 */

/** Trim + lowercase a cell or column value into an index key. Blank-ish input yields `''`. */
export function lowerKey(value: string | null | undefined): string {
	return (value ?? "").trim().toLowerCase();
}

/**
 * Fold rows into a `Map` keyed by their lowercased name.
 *
 * First match wins: none of the indexed models guarantees a unique name per org, so duplicates are
 * legal and the caller must get a stable answer. Feed `rows` in a deterministic `orderBy` and the
 * same sheet resolves the same way on every re-import.
 */
export function buildNameIndex<TRow, TValue>(
	rows: TRow[],
	nameOf: (row: TRow) => string | null | undefined,
	valueOf: (row: TRow) => TValue,
): Map<string, TValue> {
	const map = new Map<string, TValue>();
	for (const row of rows) {
		const key = lowerKey(nameOf(row));
		if (key && !map.has(key)) map.set(key, valueOf(row));
	}
	return map;
}

/** The common shape: lowercased name → row id. */
export type NameIndex = Map<string, bigint>;
