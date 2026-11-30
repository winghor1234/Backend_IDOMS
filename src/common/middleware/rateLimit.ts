import rateLimit, { ipKeyGenerator, type Options } from 'express-rate-limit';
import { env } from '@/config/env';
import { TooManyRequestsError } from '@/common/errors';

/**
 * Per-route rate limiting using express-rate-limit's default IN-MEMORY store.
 * Budgets match the reference service: login 5/min · register 10/hour ·
 * refresh 60/min · forgot-password 3/hour, plus a coarse global cap. Keyed by
 * client IP (needs `app.set('trust proxy', …)`).
 *
 * NOTE: the in-memory store is PER-INSTANCE. On a single host (the target deploy)
 * that's fine. If you scale to multiple app instances and need shared limits,
 * swap in a distributed store (e.g. `rate-limit-redis` or `@rate-limit/postgres`)
 * behind this same config — this is the only file that changes.
 */
const handler: Options['handler'] = (req, _res, next) => {
  const reset = (req as unknown as { rateLimit?: { resetTime?: Date } }).rateLimit?.resetTime;
  const retryAfter = reset ? Math.max(1, Math.ceil((reset.getTime() - Date.now()) / 1000)) : undefined;
  next(new TooManyRequestsError('Too many requests — slow down.', retryAfter));
};

const common = { standardHeaders: 'draft-7', legacyHeaders: false, handler } satisfies Partial<Options>;

export const globalLimiter = rateLimit({ ...common, windowMs: 60_000, limit: env.RATE_LIMIT_GLOBAL_PER_MINUTE });

export const loginLimiter = rateLimit({ ...common, windowMs: 60_000, limit: 5 });

export const registerLimiter = rateLimit({ ...common, windowMs: 60 * 60_000, limit: 10 });

export const refreshLimiter = rateLimit({ ...common, windowMs: 60_000, limit: 60 });

export const forgotPasswordLimiter = rateLimit({ ...common, windowMs: 60 * 60_000, limit: 3 });

/**
 * Admin-issued password reset — `POST /users/:id/send-password-reset` and the
 * platform-console equivalent. Both sit behind `authGuard` + a permission/staff check
 * already, so this is defense-in-depth rather than the primary gate `forgotPasswordLimiter`
 * is for self-service. Keyed by ACTOR rather than IP: the actor is the admin working through
 * a user list, and a whole back-office sharing one NAT egress would otherwise share one
 * 10/hour budget across every admin in the building.
 */
export const adminPasswordResetLimiter = rateLimit({
  ...common,
  windowMs: 60 * 60_000,
  limit: 10,
  keyGenerator: (req) => {
    const userId = req.auth?.userId;
    return userId ? `admin-reset:actor:${userId}` : `admin-reset:ip:${ipKeyGenerator(req.ip ?? '')}`;
  },
});

/**
 * Signed-in account changes that re-verify the CURRENT password — `/me/change-password`,
 * `/me/username`, `/me/email/remove`. Behind `authGuard`, keyed on the ACTOR: each call is a
 * guess at the signed-in person's own password, so the budget belongs to that account, not
 * to the IP of the shared network they happen to be on.
 *
 * `/me/change-password` used to ride `loginLimiter` (5/min per IP, shared with /auth/login).
 * A first sign-in after an admin-set password costs two hits of that bucket (sign in, then
 * the forced change), so the third new hire onboarded on one café's network in a minute was
 * throttled out of choosing their own first password.
 */
export const accountChangeLimiter = rateLimit({
  ...common,
  windowMs: 60_000,
  limit: 10,
  keyGenerator: (req) => {
    const userId = req.auth?.userId;
    return userId ? `account-change:actor:${userId}` : `account-change:ip:${ipKeyGenerator(req.ip ?? '')}`;
  },
});

/**
 * `POST /me/email-change` — stage a new address, which MAILS an address the caller chooses.
 * Per actor and hourly, so a signed-in account can't be turned into a mailer. It used to share
 * `forgotPasswordLimiter` (3/hour per IP) with the PUBLIC forgot page, so a few staff adding
 * their emails from one café network locked everyone there out of "Forgot password".
 */
export const emailChangeLimiter = rateLimit({
  ...common,
  windowMs: 60 * 60_000,
  limit: 5,
  keyGenerator: (req) => {
    const userId = req.auth?.userId;
    return userId ? `email-change:actor:${userId}` : `email-change:ip:${ipKeyGenerator(req.ip ?? '')}`;
  },
});

/**
 * PUBLIC biometric sign-in. `/auth/webauthn/login/options` is unauthenticated and WRITES —
 * every call mints a challenge row — so it needs a bucket of its own even though nothing
 * about it is guessable.
 *
 * Deliberately NOT `loginLimiter`: that is one 5/min/IP bucket already shared by /login,
 * /login/mfa and /platform-login, and a shared device where several staff tap Face ID in a
 * row would exhaust it and lock everyone out of the password form as well. Roomier than
 * the PIN limiter for the same reason a passkey is not a guessable secret: there is no
 * credential here to brute-force, only a signature that either verifies or does not.
 */
export const webauthnLoginLimiter = rateLimit({
  ...common,
  windowMs: 60_000,
  limit: 20,
  keyGenerator: (req) => `webauthn-login:ip:${ipKeyGenerator(req.ip ?? '')}`,
});

/**
 * Passkey ENROLMENT, behind `authGuard`. Keyed on the actor: the ceiling exists to stop a
 * compromised token filling the credential table, not to police a person who is already
 * signed in and just retried a fiddly OS prompt.
 */
export const webauthnRegisterLimiter = rateLimit({
  ...common,
  windowMs: 60_000,
  limit: 10,
  keyGenerator: (req) => {
    const userId = req.auth?.userId;
    return userId ? `webauthn-register:actor:${userId}` : `webauthn-register:ip:${ipKeyGenerator(req.ip ?? '')}`;
  },
});
