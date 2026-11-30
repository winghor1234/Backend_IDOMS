import { slugify } from '@/common/utils/slug';

describe('slugify', () => {
  it('lowercases, collapses runs of punctuation, and trims the dashes that leaves', () => {
    expect(slugify('  Dok Champa  Café & Restaurant! ')).toBe('dok-champa-caf-restaurant');
  });

  it('caps at 40 characters, which is what the org create wizard promises', () => {
    expect(slugify('a'.repeat(80))).toHaveLength(40);
  });

  /**
   * The behaviour every caller has to plan around: this is a Lao product, and Lao text keeps
   * NOTHING. Without a distinguishing fallback, two Lao-named rows in one org collapse onto the
   * same slug.
   */
  it('empties a purely Lao name and falls back', () => {
    expect(slugify('ດອກຈຳປາ')).toBe('org');
    expect(slugify('ດອກຈຳປາ', '')).toBe('');
  });

  it('keeps the Latin half of a mixed Lao/Latin name', () => {
    expect(slugify('ສາຂາ ສີໂຄດຕະບອງ (Sikhottabong)')).toBe('sikhottabong');
  });
});
