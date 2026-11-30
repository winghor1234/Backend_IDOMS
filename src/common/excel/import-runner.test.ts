import { runCommit, runPreview } from '@/common/excel/import-runner';
import type { RawRow } from '@/common/excel/types';

/**
 * Characterization tests for the generic import runner. Locks the module-agnostic contract: rows
 * are evaluated/applied in order, intra-file duplicate keys are flagged (first wins) WITHOUT
 * re-invoking the module, null keys are never deduped, and the summary/result counts are exact.
 */
const row = (rowNumber: number, values: Record<string, string>): RawRow => ({ row_number: rowNumber, values });

describe('runPreview', () => {
  it('evaluates each row and tallies the summary', () => {
    const preview = runPreview([row(2, { code: 'a' }), row(3, { code: 'b' }), row(4, { code: 'c' })], {
      keyOf: (r) => r.values.code ?? null,
      evaluate: (r) =>
        r.values.code === 'a'
          ? { status: 'CREATE' }
          : r.values.code === 'b'
            ? { status: 'UPDATE' }
            : { status: 'ERROR', message: 'bad' },
    });
    expect(preview.rows.map((r) => r.status)).toEqual(['CREATE', 'UPDATE', 'ERROR']);
    expect(preview.rows[0]?.row_number).toBe(2);
    expect(preview.summary).toEqual({ total: 3, create_count: 1, update_count: 1, error_count: 1 });
  });

  it('flags an intra-file duplicate key as ERROR without evaluating it (first wins)', () => {
    const evaluated: string[] = [];
    const preview = runPreview([row(2, { code: 'x' }), row(3, { code: 'x' })], {
      keyOf: (r) => r.values.code ?? null,
      evaluate: (r) => {
        evaluated.push(r.values.code as string);
        return { status: 'CREATE' };
      },
    });
    expect(preview.rows.map((r) => r.status)).toEqual(['CREATE', 'ERROR']);
    expect(preview.rows[1]?.message).toMatch(/duplicate/i);
    expect(evaluated).toEqual(['x']);
    expect(preview.summary.error_count).toBe(1);
  });

  it('never dedups rows whose key is null', () => {
    const preview = runPreview([row(2, {}), row(3, {})], {
      keyOf: () => null,
      evaluate: () => ({ status: 'CREATE' }),
    });
    expect(preview.rows.map((r) => r.status)).toEqual(['CREATE', 'CREATE']);
  });

  it('uses a custom duplicate message', () => {
    const preview = runPreview([row(2, { code: 'x' }), row(3, { code: 'x' })], {
      keyOf: (r) => r.values.code ?? null,
      evaluate: () => ({ status: 'CREATE' }),
      duplicateMessage: 'dup!',
    });
    expect(preview.rows[1]?.message).toBe('dup!');
  });
});

describe('runCommit', () => {
  it('applies rows in order and tallies created/updated/failed', async () => {
    const result = await runCommit([row(2, { code: 'a' }), row(3, { code: 'b' }), row(4, { code: 'c' })], {
      keyOf: (r) => r.values.code ?? null,
      apply: (r) =>
        Promise.resolve(
          r.values.code === 'a'
            ? { status: 'CREATED' }
            : r.values.code === 'b'
              ? { status: 'UPDATED' }
              : { status: 'FAILED', message: 'no' },
        ),
    });
    expect(result).toMatchObject({ created_count: 1, updated_count: 1, failed_count: 1, total: 3 });
    expect(result.items.map((i) => i.status)).toEqual(['CREATED', 'UPDATED', 'FAILED']);
    expect(result.items[0]?.row_number).toBe(2);
  });

  it('FAILs an intra-file duplicate without calling apply', async () => {
    const applied: string[] = [];
    const result = await runCommit([row(2, { code: 'x' }), row(3, { code: 'x' })], {
      keyOf: (r) => r.values.code ?? null,
      apply: (r) => {
        applied.push(r.values.code as string);
        return Promise.resolve({ status: 'CREATED' });
      },
    });
    expect(applied).toEqual(['x']);
    expect(result.items.map((i) => i.status)).toEqual(['CREATED', 'FAILED']);
    expect(result.failed_count).toBe(1);
  });
});

describe('runPreview over nested rows', () => {
  /**
   * A row can carry nested data (a member's branch list) rather than flat string cells, so the
   * runner has to be generic over the row type — the same change `runCommit` already had. These
   * lock that the nested row survives the pass and that a module's `detail` reaches the client,
   * which is how the review screen shows WHICH existing member an UPDATE matched.
   */
  interface NestedRow {
    row_number: number;
    key: string;
    branches: { name: string }[];
  }
  const nested = (row_number: number, key: string): NestedRow => ({
    row_number,
    key,
    branches: [{ name: 'Main Branch' }],
  });

  it('passes the nested row and the module detail straight through', () => {
    const preview = runPreview<NestedRow>([nested(2, 'a')], {
      keyOf: (r) => r.key,
      evaluate: () => ({ status: 'UPDATE', detail: { matched_name: 'Noy' } }),
    });
    expect(preview.rows[0]?.branches).toEqual([{ name: 'Main Branch' }]);
    expect(preview.rows[0]?.detail).toEqual({ matched_name: 'Noy' });
    expect(preview.summary.update_count).toBe(1);
  });

  it('flags the LATER duplicate, so the first occurrence stays importable', () => {
    const preview = runPreview<NestedRow>([nested(2, 'a'), nested(3, 'a')], {
      keyOf: (r) => r.key,
      evaluate: () => ({ status: 'CREATE' }),
    });
    expect(preview.rows.map((r) => r.status)).toEqual(['CREATE', 'ERROR']);
    expect(preview.rows[1]?.row_number).toBe(3);
  });
});

/**
 * The commit half now carries `field`/`code`/`detail` too. A preview cannot catch everything — a
 * unique constraint only fires on the write — so the result screen needs the same translatable
 * shape the review grid gets, or it stays the one place an operator is shown English.
 *
 * The `toBeUndefined` cases are the no-silent-breaking-change guarantee: a module that sets none of
 * the three serialises exactly as it did before this existed.
 */
describe('runCommit — the translatable decision', () => {
  it('forwards a module’s field, code and detail to the result item', async () => {
    const result = await runCommit([row(2, { code: 'a' })], {
      keyOf: (r) => r.values.code ?? null,
      apply: () =>
        Promise.resolve({
          status: 'FAILED' as const,
          message: "an item with this barcode already exists",
          field: 'barcode',
          code: 'barcodeConflict',
          detail: { value: '8850' },
        }),
    });

    expect(result.items[0]).toMatchObject({
      field: 'barcode',
      code: 'barcodeConflict',
      detail: { value: '8850' },
    });
  });

  it('leaves all three undefined for a module that sets none', async () => {
    const result = await runCommit([row(2, { code: 'a' })], {
      keyOf: (r) => r.values.code ?? null,
      apply: () => Promise.resolve({ status: 'FAILED' as const, message: 'no' }),
    });

    const item = result.items[0];
    expect(item?.message).toBe('no');
    expect(item?.field).toBeUndefined();
    expect(item?.code).toBeUndefined();
    expect(item?.detail).toBeUndefined();
  });

  it('codes the intra-file duplicate on BOTH paths, so one sentence has one translation', async () => {
    const preview = runPreview([row(2, { code: 'x' }), row(3, { code: 'x' })], {
      keyOf: (r) => r.values.code ?? null,
      evaluate: () => ({ status: 'CREATE' }),
    });
    const commit = await runCommit([row(2, { code: 'x' }), row(3, { code: 'x' })], {
      keyOf: (r) => r.values.code ?? null,
      apply: () => Promise.resolve({ status: 'CREATED' as const }),
    });

    expect(preview.rows[1]?.code).toBe('duplicateInFile');
    expect(commit.items[1]?.code).toBe('duplicateInFile');
    // The first occurrence is not a duplicate, so it carries nothing.
    expect(preview.rows[0]?.code).toBeUndefined();
    expect(commit.items[0]?.code).toBeUndefined();
  });
});
