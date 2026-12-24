import { bumpCode, fullName, isInUse, movesUsedArea, nextCode, placeChainError } from '@/modules/geo/geo.rules';

describe('isInUse', () => {
  it('is true when anything refers to the area, children included', () => {
    expect(isInUse({ projects: 0, companies: 0, branches: 0, children: 0 })).toBe(false);
    expect(isInUse({ projects: 0, companies: 0, branches: 0, children: 1 })).toBe(true);
    expect(isInUse({ projects: 0, companies: 2, branches: 0, children: 0 })).toBe(true);
  });
});

describe('fullName', () => {
  it('reads smallest first, with the district prefixed', () => {
    expect(fullName(['ນະຄອນຫຼວງວຽງຈັນ', 'ຈັນທະບູລີ', 'ຫັດສະດີ'])).toBe('ຫັດສະດີ, ເມືອງ ຈັນທະບູລີ, ນະຄອນຫຼວງວຽງຈັນ');
    expect(fullName(['ຈຳປາສັກ'])).toBe('ຈຳປາສັກ');
  });
});

describe('movesUsedArea — moving an area that projects / companies point at', () => {
  const current = { parent_id: 1n };
  const used = { projects: 1, companies: 0, branches: 0, children: 0 };
  const onlyChildren = { projects: 0, companies: 0, branches: 0, children: 5 };

  it('blocks a new parent while in use', () => {
    expect(movesUsedArea(current, { parent_id: 2n }, used)).toBe(true);
  });

  it('allows the same parent, no parent change, or a move when only children refer to it', () => {
    expect(movesUsedArea(current, { parent_id: 1n }, used)).toBe(false);
    expect(movesUsedArea(current, {}, used)).toBe(false);
    expect(movesUsedArea(current, { parent_id: 2n }, onlyChildren)).toBe(false);
  });
});

describe('placeChainError', () => {
  it('needs the level above before a lower one', () => {
    expect(placeChainError({ province_id: null, district_id: 2n, village_id: null })).toBe('district_without_province');
    expect(placeChainError({ province_id: 1n, district_id: null, village_id: 3n })).toBe('village_without_district');
  });

  it('accepts an empty or a complete chain', () => {
    expect(placeChainError({ province_id: null, district_id: null, village_id: null })).toBeNull();
    expect(placeChainError({ province_id: 1n, district_id: 2n, village_id: 3n })).toBeNull();
  });
});

describe('nextCode', () => {
  const none = new Set<string>();

  it('continues after the largest sibling code', () => {
    expect(nextCode('DISTRICT', 'LA18', ['LA1801', 'LA1803', 'LA1802'], none)).toBe('LA1804');
    expect(nextCode('VILLAGE', 'LA0101', ['LV10101', 'LV10135'], none)).toBe('LV10136');
    expect(nextCode('PROVINCE', null, ['LA01', 'LA18'], none)).toBe('LA19');
  });

  it('keeps the width when the number grows', () => {
    expect(bumpCode('LA0109')).toBe('LA0110');
    expect(nextCode('VILLAGE', 'LA1204', ['LV1204151'], none)).toBe('LV1204152');
  });

  it('starts a parent with no children in the dataset pattern', () => {
    expect(nextCode('DISTRICT', 'LA19', [], none)).toBe('LA1901');
    expect(nextCode('VILLAGE', 'LA0101', [], none)).toBe('LV10101');
    expect(nextCode('VILLAGE', 'LA1804', [], none)).toBe('LV180401');
  });

  it('ignores the old hand-made codes', () => {
    expect(nextCode('DISTRICT', 'LA02', ['D0205', 'LA0207'], none)).toBe('LA0208');
    expect(nextCode('PROVINCE', null, ['P01', 'LA01'], none)).toBe('LA02');
  });

  it('skips a code another area already uses', () => {
    // LA0203's villages end at LV20401, and LA0204's start at LV20402.
    expect(nextCode('VILLAGE', 'LA0203', ['LV20301', 'LV20401'], new Set(['LV20402', 'LV20403']))).toBe('LV20404');
  });
});
