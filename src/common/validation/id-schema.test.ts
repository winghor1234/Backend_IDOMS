import { zIdNullable } from './id-schema';

describe('zIdNullable', () => {
  const schema = zIdNullable();

  it('parses a real id in any of the three wire shapes', () => {
    expect(schema.parse('143')).toBe(143n);
    expect(schema.parse(143)).toBe(143n);
    expect(schema.parse(143n)).toBe(143n);
  });

  it('accepts null (cleared) and undefined (omitted)', () => {
    expect(schema.parse(null)).toBeNull();
    expect(schema.parse(undefined)).toBeUndefined();
  });

  it('rejects a synthetic id (≤ 0) and anything that is not an integer', () => {
    for (const bad of ['-143', 0, '0', 'abc', '', '1.5', -1.5, '1e3', '__none__']) {
      expect(schema.safeParse(bad).success).toBe(false);
    }
  });
});
