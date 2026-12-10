import { deleteBlock, nextFlags } from '@/modules/branches/branch.rules';

describe('deleteBlock', () => {
  it('never deletes the main branch', () => {
    expect(deleteBlock({ is_main: true }, { members: 0, companies: 0 })).toBe('main');
  });
  it('refuses a branch that people or companies belong to', () => {
    expect(deleteBlock({ is_main: false }, { members: 1, companies: 0 })).toBe('used');
    expect(deleteBlock({ is_main: false }, { members: 0, companies: 3 })).toBe('used');
  });
  it('allows an unused branch', () => {
    expect(deleteBlock({ is_main: false }, { members: 0, companies: 0 })).toBeNull();
  });
});

describe('nextFlags', () => {
  const plain = { is_main: false, is_active: false };
  it('turns a branch on when it becomes the main one', () => {
    expect(nextFlags(plain, { is_main: true })).toEqual({ is_main: true, is_active: true });
  });
  it('refuses to switch the main branch off', () => {
    expect(nextFlags({ is_main: true, is_active: true }, { is_active: false })).toBeNull();
    expect(nextFlags(plain, { is_main: true, is_active: false })).toBeNull();
  });
  it('keeps the current flags when nothing changes', () => {
    expect(nextFlags({ is_main: false, is_active: true }, {})).toEqual({ is_main: false, is_active: true });
    expect(nextFlags({ is_main: false, is_active: true }, { is_active: false })).toEqual({ is_main: false, is_active: false });
  });
});
