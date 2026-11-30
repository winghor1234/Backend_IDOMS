import { z } from 'zod';
import { zUsername } from '@/common/validation/username';

/**
 * Optional identity fields as the SPAs actually send them.
 *
 * A form posts an untouched optional input as `''` (or `null`), not by omitting the key — see
 * the note on `inviteUserSchema`'s staff fields. For email and username an empty string must
 * mean "none", never "validate this": `z.email()` rejects `''`, so without this a staff member
 * created with the Email box left blank would 422.
 *
 * `.optional()` is OUTERMOST on purpose (see the zod-v4 note: an optional inside a pipe makes
 * the key REQUIRED in the inferred type). Result: absent → `undefined` ("leave alone"),
 * `''`/whitespace/`null` → `null` ("none"), anything else → the validated, canonical value.
 */
export function blankToNull(v: unknown): unknown {
  return typeof v === 'string' && v.trim() === '' ? null : v;
}

/** Optional email: blank → null; otherwise trimmed, lowercased and validated. */
export function zOptionalEmail() {
  return z
    .preprocess(blankToNull, z.string().trim().toLowerCase().pipe(z.email()).nullable())
    .optional();
}

/** Optional username: blank → null; otherwise normalized and validated by the kernel. */
export function zOptionalUsername() {
  return z.preprocess(blankToNull, zUsername().nullable()).optional();
}
