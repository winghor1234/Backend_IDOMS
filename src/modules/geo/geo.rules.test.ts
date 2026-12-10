import { fullName, isInUse, movesUsedArea, placeChainError } from '@/modules/geo/geo.rules';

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
