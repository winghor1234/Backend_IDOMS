import type { RawRow } from '@/common/excel/types';
import { toRawRows } from '@/modules/users/users.controller';
import { evaluateUserRow, importRowCells, parseUserRow, type UserImportContext } from '@/modules/users/users.import';
import { type UserImportBody, userImportBody, userImportPreviewBody, userImportRow } from '@/modules/users/users.schema';

/**
 * The wire seam between route validation and the row parser. Three layers can each strip a
 * cell silently (the route body, the controller's `toRawRows` literal, the parser), and nothing
 * fails when they drift: the cell is simply gone. `barcode` is the newest cell, added for the
 * setup workbook's Users sheet.
 */

const toRaw = (wire: Record<string, unknown>): RawRow => toRawRows([wire as UserImportBody['rows'][number]])[0]!;

const routeKeys = new Set(Object.keys(userImportRow.shape));
const parserKeys = Object.keys(importRowCells.shape);

const fullRow = {
  email: 'noy@dokchampa.la',
  name: 'Noy Souk',
  role: 'Member',
  staff_id: 'S-01',
  staff_title: 'Barista',
  staff_note: 'Mornings',
  barcode: 'BDG-0001',
};

const ctx: UserImportContext = {
  memberByEmail: new Map(),
  roleIdByName: new Map([['member', 10n]]),
  seats: null,
  actingUserId: 7n,
  canWriteBarcode: true,
};

const routes = [
  ['POST /import', (row: Record<string, unknown>) => userImportBody.parse({ rows: [row] }).rows[0]],
  ['POST /import/preview', (row: Record<string, unknown>) => userImportPreviewBody.parse({ rows: [row] }).rows[0]],
] as const;

describe('users import — route body vs row parser', () => {
  it('names every cell the row parser reads (a missing name silently deletes the cell)', () => {
    expect(parserKeys.filter((key) => !routeKeys.has(key))).toEqual([]);
  });

  it("the controller's toRawRows carries every cell the row parser reads", () => {
    const carried = new Set(Object.keys(toRaw(fullRow).values));
    expect(parserKeys.filter((key) => !carried.has(key))).toEqual([]);
  });

  it.each(routes)('%s: the badge barcode survives to the parser and the dry run', (_route, parseBody) => {
    const wire = parseBody(fullRow) as Record<string, unknown>;
    const parsed = parseUserRow(toRaw(wire));
    expect(parsed.ok && parsed.value.barcode).toBe('BDG-0001');
    expect(evaluateUserRow(toRaw(wire), ctx)).toEqual({ status: 'CREATE' });
    // Without the permission the very same row is refused ON the barcode cell — which is only
    // possible because the cell arrived.
    expect(evaluateUserRow(toRaw(wire), { ...ctx, canWriteBarcode: false })).toMatchObject({
      status: 'ERROR',
      code: 'barcodeForbidden',
      field: 'barcode',
    });
  });
});
