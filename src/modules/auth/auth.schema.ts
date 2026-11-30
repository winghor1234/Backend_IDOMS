import { z } from 'zod';
import { zId } from '@/common/validation/id-schema';
import { passwordSchema } from '@/common/validation/password';

/**
 * Request schemas. Password policy matches the reference exactly: 8–128 chars, at
 * least one letter and one digit (now shared — see common/validation/password.ts). Field
 * names are wire-compatible with the SPA (`identifier`/legacy `email`, `password`,
 * `refresh_token`, `new_password`, `display_name`).
 */
const password = passwordSchema;

/**
 * What was typed into a sign-in box: an email OR a username (classified later by
 * `parseSignInId` — a username never contains "@"). Not validated as either: a malformed
 * value must fail exactly like a wrong password, never with a distinguishable 422.
 */
const signInId = z.string().trim().min(1).max(254);

/**
 * `identifier` is the field; `email` is its LEGACY alias and stays accepted indefinitely.
 * Installed PWA bundles keep posting `{ email }` long after a deploy (the same reason
 * `remember_me` below has no server default). Whichever arrives, the parsed output carries
 * only `identifier`.
 */
const signInIdFields = { identifier: signInId.optional(), email: signInId.optional() };
const hasSignInId = (v: { identifier?: string; email?: string }) => !!(v.identifier ?? v.email);
const SIGN_IN_ID_REQUIRED = { message: 'Enter a username or email', path: ['identifier'] };
function toIdentifier<T extends { identifier?: string; email?: string }>({ identifier, email, ...rest }: T) {
  return { ...rest, identifier: (identifier ?? email) as string };
}

export const registerSchema = z.object({
  email: z.email(),
  password,
  display_name: z.string().max(80).optional(),
  locale: z.string().max(10).optional(),
  marketing_opt_in: z.boolean().optional().default(false),
});

export const loginSchema = z
  .object({
    ...signInIdFields,
    password: z.string().min(1),
    /**
     * "Keep me signed in". THREE states, and the third one matters:
     *
     *   absent  an older client, built before the checkbox existed → keep today's
     *           REFRESH_TOKEN_EXPIRE_DAYS, unchanged.
     *   true    ticked (the default) → REMEMBER_ME_EXPIRE_DAYS.
     *   false   unticked, shared desk → SHORT_SESSION_EXPIRE_HOURS, and the refresh
     *           cookie is issued with no Max-Age so it dies with the browser.
     *
     * Deliberately NO `.default()`. Giving this a server-side default would collapse
     * absent into false, and the day it deploys every cached old bundle would silently
     * drop from a week-long session to a twelve-hour one.
     */
    remember_me: z.boolean().optional(),
  })
  .refine(hasSignInId, SIGN_IN_ID_REQUIRED)
  .transform(toIdentifier);

/**
 * Second step of a 2FA sign-in: the challenge token from /login (or /platform-login)
 * plus a code — either a 6-digit TOTP or a recovery code (wider bound covers the
 * `XXXXX-XXXXX` format, normalized server-side).
 */
export const loginMfaSchema = z.object({
  mfa_token: z.string().min(1),
  code: z.string().trim().min(1).max(32),
});

// refresh/logout accept the token in the body but prefer the httpOnly cookie.
export const refreshSchema = z.object({
  refresh_token: z.string().optional(),
});

export const logoutSchema = z.object({
  refresh_token: z.string().optional(),
});

/**
 * Username or email. The reply never says which (or whether the account has an email to
 * send to) — see `authService.forgotPassword`.
 */
export const forgotPasswordSchema = z
  .object(signInIdFields)
  .refine(hasSignInId, SIGN_IN_ID_REQUIRED)
  .transform(toIdentifier);

export const resetPasswordSchema = z.object({
  token: z.string().min(1),
  new_password: password,
});

export const acceptInviteSchema = z.object({
  token: z.string().min(1),
  password,
  name: z.string().max(120).optional(),
});

export const sessionParamsSchema = z.object({
  id: zId(),
});

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type LoginMfaInput = z.infer<typeof loginMfaSchema>;
export type ForgotPasswordInput = z.infer<typeof forgotPasswordSchema>;
export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>;
export type AcceptInviteInput = z.infer<typeof acceptInviteSchema>;
