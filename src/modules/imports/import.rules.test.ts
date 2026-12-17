import { describe, expect, it } from '@jest/globals';
import { FIELDS } from '@/modules/imports/import.fields';
import {
  autoMap,
  countKinds,
  cycleRange,
  inFileRepeats,
  keptAction,
  matchBank,
  matchSector,
  parseAmount,
  parseCsv,
  parseCycle,
  parseDay,
  placeIndex,
  planOf,
  resultOf,
  rowData,
  unmappedRequired,
} from '@/modules/imports/import.rules';

const iso = (d: Date | null) => d?.toISOString().slice(0, 10) ?? null;

describe('import rules — reading', () => {
  it('parses CSV with quotes, doubled quotes, CRLF and a BOM', () => {
    expect(parseCsv('﻿a,"b, c","say ""hi"""\r\n1,2,3\n')).toEqual([
      ['a', 'b, c', 'say "hi"'],
      ['1', '2', '3'],
    ]);
  });

  it('maps headers by label or alias, each column once, required ones reported', () => {
    const fields = FIELDS.COMPANY;
    const m = autoMap(fields, ['ຊື່ບໍລິສັດ', 'ເລກ TIN', 'ຂະແໜງ', 'ແຂວງ', 'ເມືອງ', 'ໂທລະສັບ', 'Email'], true);
    expect(m).toEqual({ name: 0, tin: 1, sector: 2, province: 3, district: 4, phone: 5, email: 6 });
    const partial = autoMap(fields, ['ຊື່ທຸລະກິດ *', 'something'], true);
    expect(partial.name).toBe(0);
    expect(unmappedRequired(fields, partial)).toEqual(['tin', 'sector', 'province', 'district']);
    expect(autoMap(fields, ['x', 'y'], false)).toMatchObject({ name: 0, tin: 1, sector: null });
  });

  it('builds row data from cells, with typed fixes winning', () => {
    const fields = FIELDS.PAYMENT;
    const mapping = { obligation_code: 0, tin: 1, amount: 2, paid_on: 3, bank: null, reference: 4, note: null };
    expect(rowData(fields, ['OB-1', ' 0100 ', '5', '01/12/2026', 'R1'], mapping, { amount: '6' })).toEqual({
      obligation_code: 'OB-1',
      tin: '0100',
      amount: '6',
      paid_on: '01/12/2026',
      bank: '',
      reference: 'R1',
      note: '',
    });
  });
});

describe('import rules — values', () => {
  it('reads real dates only', () => {
    expect(iso(parseDay('15/04/2027'))).toBe('2027-04-15');
    expect(iso(parseDay('5/4/2027'))).toBe('2027-04-05');
    expect(iso(parseDay('2027-04-15'))).toBe('2027-04-15');
    expect(parseDay('31/02/2027')).toBeNull();
    expect(parseDay('15-13-2027')).toBeNull();
  });

  it('reads whole kip amounts', () => {
    expect(parseAmount('22,400,000')).toBe(22_400_000n);
    expect(parseAmount('22 400 000')).toBe(22_400_000n);
    expect(parseAmount('48.500.000 kip')).toBeNull();
    expect(parseAmount('1,23')).toBeNull();
  });

  it('reads cycles and their calendar bounds', () => {
    expect(parseCycle('Q2')).toEqual({ frequency: 'QUARTERLY', index: 2 });
    expect(parseCycle('ປະຈຳປີ')).toEqual({ frequency: 'YEARLY', index: 1 });
    expect(parseCycle('m12')).toEqual({ frequency: 'MONTHLY', index: 12 });
    expect(parseCycle('Q5')).toBeNull();
    const q1 = cycleRange(2027, { frequency: 'QUARTERLY', index: 1 });
    expect([iso(q1.start), iso(q1.end)]).toEqual(['2027-01-01', '2027-03-31']);
    const feb = cycleRange(2028, { frequency: 'MONTHLY', index: 2 });
    expect(iso(feb.end)).toBe('2028-02-29');
  });

  it('matches sectors and banks', () => {
    const lo = { ENERGY: 'ພະລັງງານ', OTHER: 'ອື່ນໆ' };
    expect(matchSector('ພະລັງງານ', lo)).toBe('ENERGY');
    expect(matchSector('other', lo)).toBe('OTHER');
    expect(matchSector('ປ່າໄມ້', lo)).toBeNull();
    expect(matchBank('ST BANK', ['BCEL', 'ST_BANK'])).toBe('ST_BANK');
    expect(matchBank('KBank', ['BCEL'])).toBeNull();
  });

  it('finds provinces and districts by Lao or English name', () => {
    const places = placeIndex([
      { id: 1n, level: 'PROVINCE', parent_id: null, name_lo: 'ຈຳປາສັກ', name_en: 'Champasak' },
      { id: 2n, level: 'DISTRICT', parent_id: 1n, name_lo: 'ປາກຊ່ອງ', name_en: null },
    ]);
    expect(places.province('champasak')?.id).toBe(1n);
    expect(places.district(1n, 'ປາກຊ່ອງ')?.id).toBe(2n);
    expect(places.district(9n, 'ປາກຊ່ອງ')).toBeNull();
    expect(places.province('ປາກຊ່ອງ')).toBeNull();
  });

  it('flags repeated keys below their first row', () => {
    expect([...inFileRepeats(['A', 'B', 'A', null, null, 'B'], [2, 3, 4, 5, 6, 7])]).toEqual([
      [2, 2],
      [5, 3],
    ]);
  });
});

describe('import rules — plan and result', () => {
  const dupMatch = { title: '', key: '', old: [], new: [], can_update: true, can_create: false };

  it('counts and plans rows', () => {
    const rows = [
      { errors: [], duplicate_of: null, action: 'CREATE' as const },
      { errors: [{ field: 'tin', code: 'BAD_TIN' as const }], duplicate_of: null, action: 'CREATE' as const },
      { errors: [], duplicate_of: 5n, action: 'SKIP' as const },
      { errors: [], duplicate_of: 6n, action: 'UPDATE' as const },
    ];
    expect(countKinds(rows)).toEqual({ valid: 1, invalid: 1, duplicate: 2 });
    expect(rows.map(planOf)).toEqual(['create', 'skip', 'skip', 'update']);
  });

  it('keeps a duplicate choice only while it still applies', () => {
    expect(keptAction({ duplicate_of: 5n, action: 'UPDATE' }, { duplicate_of: 5n, match: dupMatch })).toBe('UPDATE');
    expect(keptAction({ duplicate_of: 5n, action: 'UPDATE' }, { duplicate_of: 7n, match: dupMatch })).toBe('SKIP');
    expect(keptAction({ duplicate_of: 5n, action: 'CREATE' }, { duplicate_of: 5n, match: dupMatch })).toBe('SKIP');
    expect(keptAction({ duplicate_of: 5n, action: 'SKIP' }, { duplicate_of: null, match: null })).toBe('CREATE');
  });

  it('names the result', () => {
    expect(resultOf(10, 10)).toBe('DONE');
    expect(resultOf(3, 10)).toBe('PARTIAL');
    expect(resultOf(0, 10)).toBe('FAILED');
  });
});
