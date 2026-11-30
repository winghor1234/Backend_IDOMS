import { acceptInviteSchema } from '@/modules/users/users.schema';

/**
 * `POST /users/accept-invite`'s `password` field used to be a bare `z.string().min(8)` — the
 * tenant policy (`common/validation/password.ts`) is now shared with every other place a
 * password gets CHOSEN (register, reset, admin set-password, /me/change-password), so `12345678`
 * no longer slips through here just because the portal's own client-side check was skipped.
 *
 * See `tests/users-accept-invite-contract.test.ts` for the wire-level 422 shape.
 */
describe('acceptInviteSchema password policy', () => {
  const parse = (password: string) => acceptInviteSchema.safeParse({ token: 't', password });

  it.each([
    ['12345678', 'no letter'],
    ['abcdefgh', 'no digit'],
    ['Short12', '7 characters'],
    ['Ab1'.repeat(43), '129 characters'],
  ])('rejects %s (%s), with the issue on password', (password) => {
    const result = parse(password);
    expect(result.success).toBe(false);
    expect(!result.success && result.error.issues.map((issue) => issue.path)).toEqual([['password']]);
  });

  it('accepts a password with a letter and a digit at the 8-character floor', () => {
    expect(parse('abcdefg1').success).toBe(true);
  });
});
