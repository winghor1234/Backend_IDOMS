import { zOptionalEmail, zOptionalUsername } from '@/common/validation/blank-to-null';
import {
  normalizeUsername,
  parseSignInId,
  RESERVED_USERNAMES,
  USERNAME_RE,
  usernameBase,
  usernameCandidates,
  usernameProblem,
  zUsername,
} from '@/common/validation/username';
import { burnPasswordCheck, DUMMY_BCRYPT_HASH, verifyPassword } from '@/common/utils/password';
import { userLabel } from '@/common/utils/user-label';
import { z } from 'zod';

describe('username kernel', () => {
  it('normalizes full-width keyboard input and case before anything else', () => {
    expect(normalizeUsername('  ＮＯＹ．ｄｋ１ ')).toBe('noy.dk1');
  });

  it.each([
    ['noy', null],
    ['noy.dokchampa', null],
    ['a_b-c.9', null],
    ['ab', 'invalid'], // too short
    ['a'.repeat(33), 'invalid'], // too long
    ['.noy', 'invalid'], // must start with a letter/digit
    ['noy.', 'invalid'], // …and end with one
    ['noy@dk', 'invalid'], // never an "@" — that is what makes a sign-in ID unambiguous
    ['nöy', 'invalid'],
    ['admin', 'reserved'],
    ['manager', 'reserved'],
  ])('%s → %s', (value, problem) => {
    expect(usernameProblem(value)).toBe(problem);
  });

  it('matches the migration CHECK exactly (3–32, alnum ends)', () => {
    expect(USERNAME_RE.source).toBe('^[a-z0-9][a-z0-9._-]{1,30}[a-z0-9]$');
  });

  it('zUsername outputs the canonical form and rejects reserved names', () => {
    expect(zUsername().parse(' Noy.DK ')).toBe('noy.dk');
    expect(zUsername().safeParse('Admin').success).toBe(false);
    expect(zUsername().safeParse('no y').success).toBe(false);
  });

  it('never reserves a name a real person would pick', () => {
    for (const r of RESERVED_USERNAMES) expect(r).toMatch(/^[a-z]+$/);
  });
});

describe('parseSignInId', () => {
  it('classifies by "@": email vs username, both lowercased', () => {
    expect(parseSignInId(' Owner@Demo.TEST ')).toEqual({ kind: 'email', value: 'owner@demo.test' });
    expect(parseSignInId('Noy.DK')).toEqual({ kind: 'username', value: 'noy.dk' });
  });

  it('is null for blank input', () => {
    expect(parseSignInId('   ')).toBeNull();
  });
});

describe('usernameBase / usernameCandidates', () => {
  it('turns a Latin name into a base and drops what cannot be typed', () => {
    expect(usernameBase('Noy  Phommachanh')).toBe('noy.phommachanh');
    expect(usernameBase('Élodie')).toBe('elodie');
  });

  it('gives up on a name with no ASCII form (Lao script)', () => {
    expect(usernameBase('ນ້ອຍ')).toBeNull();
  });

  it('offers base.orgslug first, then numbered variants, all valid', () => {
    const c = usernameCandidates('noy', 'dok-champa');
    expect(c[0]).toBe('noy.dok-champa');
    expect(c).toContain('noy2');
    for (const v of c) expect(usernameProblem(v)).toBeNull();
  });

  it('keeps every candidate within 32 chars', () => {
    for (const v of usernameCandidates('a'.repeat(32), 'shop'))
      expect(v.length).toBeLessThanOrEqual(32);
  });
});

describe('optional identity fields', () => {
  const S = z.object({ email: zOptionalEmail(), username: zOptionalUsername() });

  it('absent stays absent, blank becomes null', () => {
    expect(S.parse({})).toEqual({});
    expect(S.parse({ email: '', username: '  ' })).toEqual({ email: null, username: null });
  });

  it('canonicalizes real values', () => {
    expect(S.parse({ email: ' Noy@Gmail.COM ', username: 'Noy.DK' })).toEqual({
      email: 'noy@gmail.com',
      username: 'noy.dk',
    });
  });

  it('still validates what is present', () => {
    expect(S.safeParse({ email: 'not-an-email' }).success).toBe(false);
    expect(S.safeParse({ username: 'admin' }).success).toBe(false);
  });
});

describe('burnPasswordCheck', () => {
  it('spends a real bcrypt comparison and always fails', async () => {
    expect(DUMMY_BCRYPT_HASH).toMatch(/^\$2[aby]\$12\$/);
    await expect(burnPasswordCheck('anything')).resolves.toBe(false);
    await expect(verifyPassword('anything', DUMMY_BCRYPT_HASH)).resolves.toBe(false);
  });
});

describe('userLabel', () => {
  it('prefers name, then username, then email, then #id', () => {
    expect(userLabel({ id: 7n, name: 'Noy', username: 'noy', email: 'n@x.co' })).toBe('Noy');
    expect(userLabel({ id: 7n, name: '  ', username: 'noy', email: 'n@x.co' })).toBe('noy');
    expect(userLabel({ id: 7n, name: null, username: null, email: 'n@x.co' })).toBe('n@x.co');
    expect(userLabel({ id: 7n })).toBe('#7');
    expect(userLabel(null)).toBe('');
  });
});
