import { z } from 'zod';

/**
 * The tenant password policy: 8–128 chars, at least one letter and one digit. One definition
 * for every place a person or an admin CHOOSES a password (register, reset, admin
 * set-password, the staff-create "Set a password now" path), so the rule can't drift between
 * them. Moved here from `auth.schema.ts`, which still re-uses it.
 *
 * The platform console's staff-typed temp passwords keep their own, stricter `staffPassword`
 * (12+) in `platform-admin.schema.ts` — a password read out over the phone warrants it.
 */
export const passwordSchema = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .max(128, 'Password must be at most 128 characters')
  .refine(
    (v) => /[A-Za-z]/.test(v) && /\d/.test(v),
    'Password must include at least one letter and one digit',
  );
