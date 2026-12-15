import { describe, expect, it } from '@jest/globals';
import { extraDays, statusesOf, tabOf } from '@/modules/extensions/extension.rules';

describe('extension tabs', () => {
  it('groups returned and withdrawn requests with the rejected ones', () => {
    expect(statusesOf('REJECTED')).toEqual(['REJECTED', 'RETURNED', 'CANCELLED']);
    expect(statusesOf('PENDING')).toEqual(['PENDING']);
    expect(tabOf('RETURNED')).toBe('REJECTED');
    expect(tabOf('DRAFT')).toBe('DRAFT');
  });
});

describe('extraDays', () => {
  it('counts the days the new due date adds', () => {
    expect(extraDays(new Date('2026-12-10'), new Date('2027-03-10'))).toBe(90);
    expect(extraDays(null, new Date('2027-03-10'))).toBeNull();
  });
});
