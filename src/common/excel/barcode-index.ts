/**
 * Barcode/code → id index primitives shared by the Excel importers, and the one rule that decides
 * which key a relation cell resolves on.
 *
 * A spreadsheet can name a relation two ways: in words (the label a human reads) or by its scan
 * code (the key a machine reads). Names are renameable and are not unique per org — the reason
 * {@link buildNameIndex} has to document "first match wins" — so a sheet keyed only on names breaks
 * the moment anyone renames a category, and cannot distinguish two branches that each run a "Grill".
 * A barcode/code can.
 *
 * Both are kept: the barcode is authoritative when present, the name is the fallback when it is
 * blank, so every sheet written before the barcode columns existed still imports unchanged.
 *
 * Pure: no Prisma. The reads live in {@link OrgLookupRepository} and each module's repository.
 */

import { lowerKey } from './name-index';

/** The common shape: lowercased barcode/code → row id. */
export type BarcodeIndex = Map<string, bigint>;

/**
 * A relation resolvable by EITHER key, which is what {@link resolveRelation} consumes.
 *
 * Generic in the value because not every index maps to a bare id — a role index might carry
 * `is_system`. The second map is keyed on `barcode` for most relations and on `code` for
 * code-keyed ones; the name is deliberate about which.
 */
export interface DualIndex<T = bigint> {
	byName: Map<string, T>;
	byKey: Map<string, T>;
}

/**
 * For models with NO unique constraint on `barcode`. Uniqueness on those is enforced in the
 * service layer against live rows, which says nothing about rows written before that check
 * existed, so a barcode CAN legitimately map to more than one row and the importer has to say so
 * rather than pick one.
 */
export type AmbiguousBarcodeIndex = Map<string, bigint[]>;

/** Fold rows into `barcode → id`. First match wins, matching `buildNameIndex`. */
export function buildBarcodeIndex<TRow, TValue>(
	rows: TRow[],
	barcodeOf: (row: TRow) => string | null | undefined,
	valueOf: (row: TRow) => TValue,
): Map<string, TValue> {
	const map = new Map<string, TValue>();
	for (const row of rows) {
		const key = lowerKey(barcodeOf(row));
		if (key && !map.has(key)) map.set(key, valueOf(row));
	}
	return map;
}

/** Fold rows into `barcode → id[]`, keeping EVERY match so the caller can detect ambiguity. */
export function buildAmbiguousBarcodeIndex<TRow>(
	rows: TRow[],
	barcodeOf: (row: TRow) => string | null | undefined,
	idOf: (row: TRow) => bigint,
): AmbiguousBarcodeIndex {
	const map: AmbiguousBarcodeIndex = new Map();
	for (const row of rows) {
		const key = lowerKey(barcodeOf(row));
		if (!key) continue;
		const bucket = map.get(key);
		if (bucket) bucket.push(idOf(row));
		else map.set(key, [idOf(row)]);
	}
	return map;
}

/**
 * What one relation cell pair resolved to. `absent` means neither cell was filled in.
 *
 * Generic in the indexed value because not every index maps to a bare id: a role index might
 * carry `is_system` so an assignment to a locked role can be rejected without a second read.
 * `input` is the cell
 * text AS THE OPERATOR TYPED IT — it goes on screen next to that cell, so it is never the
 * lowercased lookup key.
 */
export type RelationHit<T> =
	| { kind: 'ok'; value: T }
	| { kind: 'barcodeMiss'; input: string }
	| { kind: 'barcodeAmbiguous'; input: string; count: number }
	| { kind: 'nameMiss'; input: string }
	| { kind: 'absent' };

/**
 * Resolve one relation from its (barcode, name) cell pair. THE rule, in one place:
 *
 *  1. Barcode filled → look the barcode up, and **only** the barcode. A miss is an error.
 *  2. Barcode blank  → fall back to the case-insensitive name match, unchanged from before.
 *  3. Both blank     → `absent`; the caller decides whether that relation was required.
 *
 * Step 1 deliberately does NOT fall back to the name on a miss. A mistyped barcode that quietly
 * resolved by name would point the row at a different record than the operator asked for, and the
 * row would come back green — the failure would only surface later, as the wrong item behind a
 * scan. Failing the row is recoverable; silently resolving the wrong one is not.
 *
 * An `AmbiguousBarcodeIndex` reports `barcodeAmbiguous` rather than picking, for the same reason:
 * the honest answer to "which of these two?" is to ask.
 */
export function resolveRelation<T>(opts: {
	barcodeCell: string | null | undefined;
	nameCell: string | null | undefined;
	/**
	 * `Map<string, T[]>` marks an index with no DB unique behind it. Told apart at runtime by
	 * `Array.isArray`, so `T` must not itself be an array — none of the indexed values is.
	 */
	byBarcode: Map<string, T> | Map<string, T[]>;
	byName: Map<string, T>;
}): RelationHit<T> {
	const barcode = lowerKey(opts.barcodeCell);
	if (barcode) {
		const hit = opts.byBarcode.get(barcode);
		if (hit === undefined) return { kind: 'barcodeMiss', input: (opts.barcodeCell ?? '').trim() };
		if (Array.isArray(hit)) {
			if (hit.length > 1) {
				return {
					kind: 'barcodeAmbiguous',
					input: (opts.barcodeCell ?? '').trim(),
					count: hit.length,
				};
			}
			// A single-element bucket is unambiguous — `hit[0]` is present because length === 1.
			return { kind: 'ok', value: hit[0] as T };
		}
		return { kind: 'ok', value: hit };
	}

	const name = lowerKey(opts.nameCell);
	if (!name) return { kind: 'absent' };
	const found = opts.byName.get(name);
	return found === undefined
		? { kind: 'nameMiss', input: (opts.nameCell ?? '').trim() }
		: { kind: 'ok', value: found };
}

/** The module's own codes for the two ways a relation cell can miss, so the client can translate each. */
export interface RelationCodes {
	/** A filled key cell that matched nothing — `branchBarcodeNotFound`, `roleCodeNotFound`. */
	barcode: string;
	/** A name that matched nothing — `categoryNotFound`. */
	name: string;
}

/** Which cells a relation lives in and how its failures should read. */
export interface RelationSpec {
	/** The NAME cell's column key; a name miss is reported under it. */
	field: string;
	/**
	 * The KEY cell's column key; a key miss is reported under it. Defaults to `${field}_barcode`,
	 * the pair `relation()` templates; list cells (`branches_barcodes`) and code-keyed relations
	 * (`excluded_role_codes`) name theirs, or the review grid can never mark the rejection
	 * fixed — it watches the column the rejection names, and that column would not exist.
	 */
	keyField?: string;
	/** What the key is called in the sentence. `barcode` unless the index is keyed on a `code`. */
	keyKind?: 'barcode' | 'code';
	codes: RelationCodes;
	/** The related thing, singular, as the sentence names it — `branch`, `role`. */
	noun: string;
}

/**
 * A row rejection for a relation that did not resolve. Structurally a `RowDecision`, so every
 * importer can return it as its own decision type without a cast; typed here rather than imported
 * so this file stays free of the import runner.
 */
export interface RelationFailure {
	status: 'ERROR';
	code: string;
	message: string;
	field: string;
	detail: { value: string };
}

/**
 * Turn a failed {@link RelationHit} into the row rejection for that column, or `null` when the
 * hit resolved (or was `absent` — whether an absent relation is an error is the caller's call).
 *
 * One helper so every importer reports the same three distinctions with the same wording: a key
 * that matched nothing, a key held by several rows, and a name that matched nothing. The
 * ambiguity code is fixed (`barcodeAmbiguous`) because it means the same thing everywhere.
 */
export function relationFailure(hit: RelationHit<unknown>, spec: RelationSpec): RelationFailure | null {
	const keyField = spec.keyField ?? `${spec.field}_barcode`;
	const keyKind = spec.keyKind ?? 'barcode';
	switch (hit.kind) {
		case 'barcodeMiss':
			return {
				status: 'ERROR',
				code: spec.codes.barcode,
				message: `no ${spec.noun} has the ${keyKind} '${hit.input}'`,
				field: keyField,
				detail: { value: hit.input },
			};
		case 'barcodeAmbiguous':
			return {
				status: 'ERROR',
				code: 'barcodeAmbiguous',
				message: `${hit.count} ${spec.noun}s share the ${keyKind} '${hit.input}' — fix the duplicates, or name it instead`,
				field: keyField,
				detail: { value: hit.input },
			};
		case 'nameMiss':
			return {
				status: 'ERROR',
				code: spec.codes.name,
				message: `${spec.noun} '${hit.input}' was not found`,
				field: spec.field,
				detail: { value: hit.input },
			};
		default:
			return null;
	}
}

/**
 * Resolve a list cell pair — a `;`-separated names cell and a `;`-separated keys cell — to one
 * deduped id list, or the first failure.
 *
 * Keys are resolved first, then names, each through {@link resolveRelation} on its own, so the
 * same rule holds per entry: a filled key is looked up as a key only. The two lists are unioned by
 * id, so a branch named in both cells is one branch. `idOf` extracts the id when the index carries
 * more than a bare id (a role index carries `is_system`).
 */
export function resolveList<T>(
	names: string[],
	keys: string[],
	index: DualIndex<T> | { byName: Map<string, T>; byKey: Map<string, T[]> },
	idOf: (value: T) => bigint,
	spec: RelationSpec,
): { ids: bigint[] } | { error: RelationFailure } {
	const ids: bigint[] = [];
	const seen = new Set<string>();
	const push = (id: bigint) => {
		const key = id.toString();
		if (!seen.has(key)) {
			seen.add(key);
			ids.push(id);
		}
	};
	for (const key of keys) {
		const hit = resolveRelation({
			barcodeCell: key,
			nameCell: null,
			byBarcode: index.byKey,
			byName: index.byName,
		});
		const error = relationFailure(hit, spec);
		if (error) return { error };
		if (hit.kind === 'ok') push(idOf(hit.value));
	}
	for (const name of names) {
		const hit = resolveRelation({
			barcodeCell: null,
			nameCell: name,
			byBarcode: index.byKey,
			byName: index.byName,
		});
		const error = relationFailure(hit, spec);
		if (error) return { error };
		if (hit.kind === 'ok') push(idOf(hit.value));
	}
	return { ids };
}
