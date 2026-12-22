import { ALL_BRANCHES, dataScopeOf, defaultCompanyBranch, inScope } from '@/common/access/data-scope';

const own = { all: false, branchId: 3n } as const;

describe('data scope', () => {
  it('lets no branch and the main branch see everything', () => {
    expect(dataScopeOf(null)).toEqual(ALL_BRANCHES);
    expect(dataScopeOf({ id: 1n, is_main: true })).toEqual(ALL_BRANCHES);
    expect(dataScopeOf({ id: 3n, is_main: false })).toEqual(own);
  });

  it('limits a provincial branch to its own businesses', () => {
    expect(inScope(own, 3n)).toBe(true);
    expect(inScope(own, 4n)).toBe(false);
    expect(inScope(own, null)).toBe(false);
    expect(inScope(ALL_BRANCHES, null)).toBe(true);
  });

  it('puts a new business in the own branch, else the main one', () => {
    expect(defaultCompanyBranch(own, 1n)).toBe(3n);
    expect(defaultCompanyBranch(ALL_BRANCHES, 1n)).toBe(1n);
    expect(defaultCompanyBranch(ALL_BRANCHES, null)).toBeNull();
  });
});
