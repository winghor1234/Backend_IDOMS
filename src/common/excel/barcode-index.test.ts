import {
	buildAmbiguousBarcodeIndex,
	buildBarcodeIndex,
	relationFailure,
	resolveList,
	resolveRelation,
} from '@/common/excel/barcode-index';

/**
 * The whole point of this file is the ONE rule every importer resolves a relation by, and the
 * single most dangerous way to get it wrong: falling back to the name when a supplied barcode
 * misses. That turns an operator's typo into a silent write against a different record, behind a
 * row that reports success. Every other case is recoverable; that one is not, so it gets its own
 * test and its own name.
 */

const byName = new Map<string, bigint>([
	['espresso', 1n],
	['iced latte', 2n],
]);

const byBarcode = buildBarcodeIndex(
	[
		{ barcode: '4006381333931', id: 10n },
		{ barcode: 'RM-1407', id: 11n },
	],
	(r) => r.barcode,
	(r) => r.id,
);

describe('resolveRelation', () => {
	it('resolves on the barcode when one is given', () => {
		expect(resolveRelation({ barcodeCell: '4006381333931', nameCell: '', byBarcode, byName })).toEqual({
			kind: 'ok',
			value: 10n,
		});
	});

	it('prefers the barcode over the name when BOTH are given', () => {
		// The name column is written by the export for humans; the barcode is the machine key.
		expect(
			resolveRelation({ barcodeCell: 'RM-1407', nameCell: 'Espresso', byBarcode, byName }),
		).toEqual({ kind: 'ok', value: 11n });
	});

	it('does NOT fall back to the name when the barcode misses — the silent-wrong-record bug', () => {
		const hit = resolveRelation({
			barcodeCell: '9999999999999',
			nameCell: 'Espresso',
			byBarcode,
			byName,
		});
		// Espresso resolves perfectly by name. Resolving to it here would be the bug.
		expect(hit).toEqual({ kind: 'barcodeMiss', input: '9999999999999' });
	});

	it('falls back to the name when the barcode cell is blank or whitespace', () => {
		for (const blank of ['', '   ', null, undefined]) {
			expect(resolveRelation({ barcodeCell: blank, nameCell: 'Espresso', byBarcode, byName })).toEqual(
				{ kind: 'ok', value: 1n },
			);
		}
	});

	it('matches barcodes and names case-insensitively', () => {
		expect(resolveRelation({ barcodeCell: 'rm-1407', nameCell: '', byBarcode, byName })).toEqual({
			kind: 'ok',
			value: 11n,
		});
		expect(resolveRelation({ barcodeCell: '', nameCell: 'ICED LATTE', byBarcode, byName })).toEqual({
			kind: 'ok',
			value: 2n,
		});
	});

	it('reports a name miss distinctly from a barcode miss', () => {
		expect(resolveRelation({ barcodeCell: '', nameCell: 'Flat White', byBarcode, byName })).toEqual({
			kind: 'nameMiss',
			input: 'Flat White',
		});
	});

	it('is `absent` when neither cell is filled in', () => {
		expect(resolveRelation({ barcodeCell: '', nameCell: '', byBarcode, byName })).toEqual({
			kind: 'absent',
		});
		expect(resolveRelation({ barcodeCell: null, nameCell: null, byBarcode, byName })).toEqual({
			kind: 'absent',
		});
	});

	it('reports the ORIGINAL spelling in a miss, not the lowercased lookup key', () => {
		// It goes on screen next to the cell the operator typed.
		expect(
			resolveRelation({ barcodeCell: '  ABC-999  ', nameCell: '', byBarcode, byName }),
		).toEqual({ kind: 'barcodeMiss', input: 'ABC-999' });
	});
});

describe('resolveRelation with an ambiguous index', () => {
	// Prep items, measurement units and portion sets have no DB unique on barcode — uniqueness is
	// service-layer only, which says nothing about rows written before that check existed.
	const ambiguous = buildAmbiguousBarcodeIndex(
		[
			{ barcode: 'DUP-1', id: 20n },
			{ barcode: 'DUP-1', id: 21n },
			{ barcode: 'SOLO', id: 22n },
		],
		(r) => r.barcode,
		(r) => r.id,
	);

	it('resolves a barcode held by exactly one row', () => {
		expect(
			resolveRelation({ barcodeCell: 'SOLO', nameCell: '', byBarcode: ambiguous, byName }),
		).toEqual({ kind: 'ok', value: 22n });
	});

	it('refuses to pick when two rows share a barcode, and says how many', () => {
		expect(
			resolveRelation({ barcodeCell: 'DUP-1', nameCell: '', byBarcode: ambiguous, byName }),
		).toEqual({ kind: 'barcodeAmbiguous', input: 'DUP-1', count: 2 });
	});
});

describe('buildBarcodeIndex', () => {
	it('skips blank barcodes and keeps the first of a duplicate pair', () => {
		const index = buildBarcodeIndex(
			[
				{ barcode: null, id: 1n },
				{ barcode: '  ', id: 2n },
				{ barcode: 'X', id: 3n },
				{ barcode: 'x', id: 4n },
			],
			(r) => r.barcode,
			(r) => r.id,
		);
		expect(index.size).toBe(1);
		expect(index.get('x')).toBe(3n);
	});
});

describe('relationFailure', () => {
	const spec = {
		field: 'category',
		codes: { barcode: 'categoryBarcodeNotFound', name: 'categoryNotFound' },
		noun: 'category',
	};

	it('is null for a hit, and for an absent pair — whether absent is an error is the caller’s call', () => {
		expect(relationFailure({ kind: 'ok', value: 1n }, spec)).toBeNull();
		expect(relationFailure({ kind: 'absent' }, spec)).toBeNull();
	});

	it('hangs a key miss under the `_barcode` twin of the name column by default', () => {
		expect(relationFailure({ kind: 'barcodeMiss', input: 'X1' }, spec)).toEqual({
			status: 'ERROR',
			code: 'categoryBarcodeNotFound',
			message: "no category has the barcode 'X1'",
			field: 'category_barcode',
			detail: { value: 'X1' },
		});
	});

	it('hangs a name miss under the name column with the module’s name code', () => {
		expect(relationFailure({ kind: 'nameMiss', input: 'Drinks' }, spec)).toMatchObject({
			code: 'categoryNotFound',
			field: 'category',
			detail: { value: 'Drinks' },
		});
	});

	it('lets a list or code-keyed relation name its own key column and key word', () => {
		const failure = relationFailure(
			{ kind: 'barcodeMiss', input: 'ADM' },
			{
				field: 'excluded_roles',
				keyField: 'excluded_role_codes',
				keyKind: 'code',
				codes: { barcode: 'roleCodeNotFound', name: 'roleNotFound' },
				noun: 'role',
			},
		);
		// The review grid watches the column the rejection names to decide when an edit has fixed
		// it; `excluded_roles_barcode` is not a column, so the rejection could never clear.
		expect(failure).toMatchObject({
			code: 'roleCodeNotFound',
			field: 'excluded_role_codes',
			message: "no role has the code 'ADM'",
		});
	});

	it('reports a shared barcode with the fixed ambiguity code and the count', () => {
		expect(relationFailure({ kind: 'barcodeAmbiguous', input: 'RM-1', count: 2 }, spec)).toMatchObject({
			code: 'barcodeAmbiguous',
			field: 'category_barcode',
			message: "2 categorys share the barcode 'RM-1' — fix the duplicates, or name it instead",
		});
	});
});

describe('resolveList', () => {
	const index = { byName, byKey: byBarcode };
	const spec = {
		field: 'branches',
		keyField: 'branches_barcodes',
		codes: { barcode: 'branchBarcodeNotFound', name: 'branchNotFound' },
		noun: 'branch',
	};

	it('unions the key list and the name list by id, keys first', () => {
		expect(resolveList(['Espresso', 'Iced Latte'], ['RM-1407'], index, (id) => id, spec)).toEqual({
			ids: [11n, 1n, 2n],
		});
	});

	it('dedupes an entry named in both cells', () => {
		const both = { byName: new Map([['grill', 7n]]), byKey: new Map([['k7', 7n]]) };
		expect(resolveList(['Grill'], ['K7'], both, (id) => id, spec)).toEqual({ ids: [7n] });
	});

	it('fails on the first key that misses, under the key column, without trying the name', () => {
		expect(resolveList(['Espresso'], ['NOPE'], index, (id) => id, spec)).toEqual({
			error: {
				status: 'ERROR',
				code: 'branchBarcodeNotFound',
				message: "no branch has the barcode 'NOPE'",
				field: 'branches_barcodes',
				detail: { value: 'NOPE' },
			},
		});
	});

	it('fails on a name that misses, under the name column', () => {
		expect(resolveList(['Mocha'], [], index, (id) => id, spec)).toMatchObject({
			error: { code: 'branchNotFound', field: 'branches', detail: { value: 'Mocha' } },
		});
	});

	it('extracts the id from a richer indexed value', () => {
		const rich = {
			byName: new Map([['admin', { id: 3n, is_system: true }]]),
			byKey: new Map([['adm', { id: 3n, is_system: true }]]),
		};
		expect(resolveList(['Admin'], ['ADM'], rich, (v) => v.id, spec)).toEqual({ ids: [3n] });
	});
});
