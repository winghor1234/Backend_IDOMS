import { z } from 'zod';
import { CONTENT_LOCALES } from '@/common/locale';
import { blankToNull } from '@/common/validation/blank-to-null';
import { zId } from '@/common/validation/id-schema';
import { passwordSchema } from '@/common/validation/password';
import { zUsername } from '@/common/validation/username';

/** Shared `:id` path param for /me/security/{sessions,api-keys}/:id. */
export const meIdParam = z.object({ id: zId() });

/**
 * GET /me/security/sessions. `active` (the default) is the "your devices" list;
 * `all` is the sign-in history, which includes revoked and expired sessions and is
 * therefore the only view where `limit` means anything.
 */
export const listSessionsQuery = z.object({
  status: z.enum(['active', 'all']).optional().default('active'),
  limit: z.coerce.number().int().min(1).max(200).optional(),
});
export type ListSessionsQuery = z.infer<typeof listSessionsQuery>;

/**
 * POST /me/security/api-keys. `expires_at` is coerced from an ISO string to a
 * Date (or null). `scopes` defaults to an empty list.
 */
export const createApiKeySchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(80),
  scopes: z.array(z.string().max(120)).max(50).optional().default([]),
  expires_at: z.coerce.date().nullable().optional(),
});

/**
 * PATCH /me/profile — the caller's own name / bio / phone only. Email moves through
 * the staged email-change flow; avatar through /me/avatar; role, staff title and
 * branch access are administrator-set (PATCH /users/:id). A cleared field arrives as
 * null (or ""), and the service stores null — never an empty string.
 */
export const updateProfileSchema = z
  .object({
    name: z.string().trim().max(120).nullable().optional(),
    bio: z.string().trim().max(500).nullable().optional(),
    phone: z.string().trim().max(40).nullable().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'At least one field must be provided' });

const themeEnum = z.enum(['light', 'dark', 'system']);

/**
 * Closed sets for the regional preferences — the SINGLE SOURCE OF TRUTH. Each
 * front-end mirrors these in its own prefs types; a value added on one side only
 * yields a 422 the UI cannot explain, so keep them in lockstep.
 *   - date_format / time_format are date-fns tokens (the SPA shows an EXAMPLE, e.g.
 *     `23/07/2026`, never the mask).
 *   - landing_route is an ALLOWLIST, not a free string: the server stores and replays
 *     it as a post-sign-in redirect target, so an open value would be a stored open
 *     redirect.
 *   - LOCALE_TAGS is the language picker's list; locale itself is validated loosely
 *     (well-formed BCP-47) so regional variants like `en-US` still round-trip.
 */
export const DATE_FORMATS = ['dd/MM/yyyy', 'MM/dd/yyyy', 'yyyy-MM-dd', 'd MMM yyyy', 'MMM d, yyyy'] as const;
export const TIME_FORMATS = ['HH:mm', 'h:mm a'] as const;
export const LANDING_ROUTES = ['/dashboard'] as const;
export const DENSITIES = ['comfortable', 'compact'] as const;
/**
 * The language picker's list — an alias of `CONTENT_LOCALES` (`@/common/locale`), which is
 * now the single declaration of the product's locale set. Membership is unchanged; the
 * order is canonical (`zh` before `vi`) rather than this file's previous alphabetical one,
 * which nothing consumed.
 */
export const LOCALE_TAGS = CONTENT_LOCALES;

const localeTag = z
  .string()
  .trim()
  .max(35)
  .regex(/^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/, "Malformed locale; expected like 'en' or 'en-US'");

/**
 * IANA zone name, validated against the runtime's OWN tz database via
 * `Intl.DateTimeFormat` — so the accepted set never drifts from what the platform can
 * actually format (an unknown zone throws a RangeError here). null = follow system.
 */
const timezone = z
  .string()
  .trim()
  .max(64)
  .refine(
    (tz) => {
      try {
        new Intl.DateTimeFormat('en-US', { timeZone: tz });
        return true;
      } catch {
        return false;
      }
    },
    { message: 'Unknown time zone' },
  );

/**
 * PUT/PATCH /me/preferences — a partial patch. Currency normalization
 * (uppercase / empty→null) happens in the service so the schema stays simple.
 */
export const updatePreferencesSchema = z.object({
  locale: localeTag.optional(),
  theme: themeEnum.optional(),
  currency_display_override: z.string().trim().max(3).nullable().optional(),
  marketing_opt_in: z.boolean().optional(),
  density: z.enum(DENSITIES).optional(),
  reduce_motion: z.boolean().optional(),
  timezone: timezone.nullable().optional(),
  date_format: z.enum(DATE_FORMATS).optional(),
  time_format: z.enum(TIME_FORMATS).optional(),
  number_locale: localeTag.optional(),
  landing_route: z.enum(LANDING_ROUTES).optional(),
});

/**
 * POST /me/change-password. `current_password` re-proves identity — an unlocked
 * session is not enough — so a wrong value is 401, not 400 (the route rides the per-actor
 * `accountChangeLimiter` because the field is an oracle for the account's password).
 * `revoke_other_sessions` defaults true: someone rotating a password usually suspects
 * exposure. Unlike POST /auth/logout-all it spares the caller's own session.
 *
 * `new_password` gets the tenant policy (`passwordSchema`), the same as register, reset and
 * an admin's "Set a password now". This route also answers the first-sign-in gate, so a
 * length-only rule here let a person swap an admin-set password for `12345678`.
 * `current_password` stays `min(1)`: it is only compared with the stored hash, and a
 * password set before the policy existed must still be able to prove who you are.
 */
export const changePasswordSchema = z.object({
  current_password: z.string().min(1),
  new_password: passwordSchema,
  revoke_other_sessions: z.boolean().optional().default(true),
});

/**
 * POST /me/email-change — stage a change to a new address. Current password is
 * re-verified (an unlocked session is not proof of identity). The live `email` does
 * NOT move here; it moves only once the new inbox proves it can receive mail.
 */
export const emailChangeRequestSchema = z.object({
  new_email: z.email().max(255),
  current_password: z.string().min(1),
});

/**
 * PUT /me/username — set, change, or remove your username. The key is REQUIRED (`null` or
 * `''` removes it, which needs an email on file); the current password is re-verified, as for
 * every other sign-in detail.
 */
export const changeUsernameSchema = z.object({
  username: z.preprocess(blankToNull, zUsername().nullable()),
  current_password: z.string().min(1),
});

/**
 * POST /me/email/remove — a POST, not `DELETE /me/email`: no SPA's `apiClient.delete` sends a
 * body, and this one carries the current password (same reason as
 * `POST /me/security/mfa/disable`). Needs a username to sign in with afterwards.
 */
export const removeEmailSchema = z.object({
  current_password: z.string().min(1),
});

/** POST /me/email-change/verify — PUBLIC; the opaque token is the credential. */
export const emailChangeVerifySchema = z.object({
  token: z.string().min(1).max(512),
});

/**
 * POST /me/security/mfa/verify — a code from the authenticator app. 6 digits for TOTP;
 * a slightly wider bound tolerates a pasted code with spaces (normalized server-side).
 */
export const mfaVerifySchema = z.object({
  code: z.string().trim().min(6).max(10),
});

/**
 * POST /me/security/mfa/disable and .../recovery-codes/regenerate — both re-verify the
 * current password (an unlocked session is not proof of identity), so they ride the
 * login limiter and answer 401 on a wrong password.
 */
export const mfaPasswordSchema = z.object({
  password: z.string().min(1),
});

export type CreateApiKeyInput = z.infer<typeof createApiKeySchema>;
export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;
export type UpdatePreferencesInput = z.infer<typeof updatePreferencesSchema>;
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;
export type EmailChangeRequestInput = z.infer<typeof emailChangeRequestSchema>;
export type ChangeUsernameInput = z.infer<typeof changeUsernameSchema>;
export type RemoveEmailInput = z.infer<typeof removeEmailSchema>;
export type EmailChangeVerifyInput = z.infer<typeof emailChangeVerifySchema>;
export type MfaVerifyInput = z.infer<typeof mfaVerifySchema>;
export type MfaPasswordInput = z.infer<typeof mfaPasswordSchema>;
