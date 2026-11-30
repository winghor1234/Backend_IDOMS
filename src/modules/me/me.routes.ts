import { Router } from 'express';
import { asyncHandler } from '@/common/utils/asyncHandler';
import {
  accountChangeLimiter,
  authGuard,
  emailChangeLimiter,
  forgotPasswordLimiter,
  loginLimiter,
  validate,
} from '@/common/middleware';
import { uploadSingle } from '@/common/middleware/upload';
import { meController } from '@/modules/me/me.controller';
import {
  changePasswordSchema,
  changeUsernameSchema,
  createApiKeySchema,
  emailChangeRequestSchema,
  emailChangeVerifySchema,
  listSessionsQuery,
  meIdParam,
  mfaPasswordSchema,
  mfaVerifySchema,
  removeEmailSchema,
  updatePreferencesSchema,
  updateProfileSchema,
} from '@/modules/me/me.schema';

/** Mounted at /api/v1/me. All endpoints are self-scoped (authGuard only). */
export const meRoutes = Router();

meRoutes.get('/', authGuard, asyncHandler(meController.getMe));

// Self-service profile — name / bio / phone only.
meRoutes.patch(
  '/profile',
  authGuard,
  validate({ body: updateProfileSchema }),
  asyncHandler(meController.updateProfile),
);

// Avatar — multipart upload / remove. Self-scoped; no `platform.files.upload` gate.
meRoutes.post('/avatar', authGuard, uploadSingle('file'), asyncHandler(meController.uploadAvatar));
meRoutes.delete('/avatar', authGuard, asyncHandler(meController.deleteAvatar));

// Password rotation. `current_password` is a password oracle, so it is limited — per ACTOR,
// after authGuard (see `accountChangeLimiter`: the per-IP login bucket throttled new hires out
// of their forced first change).
meRoutes.post(
  '/change-password',
  authGuard,
  accountChangeLimiter,
  validate({ body: changePasswordSchema }),
  asyncHandler(meController.changePassword),
);

// Sign-in details. Same oracle, same limiter. Removing the username needs an email and
// removing the email needs a username — a person always keeps one way to sign in.
meRoutes.put(
  '/username',
  authGuard,
  accountChangeLimiter,
  validate({ body: changeUsernameSchema }),
  asyncHandler(meController.changeUsername),
);
meRoutes.post(
  '/email/remove',
  authGuard,
  accountChangeLimiter,
  validate({ body: removeEmailSchema }),
  asyncHandler(meController.removeEmail),
);

// Staged email change — also how a username-only account ADDS its first email. Stage → 202
// (auth + password). Verify is PUBLIC — the token is the credential and the link is clicked
// from an inbox, possibly on another device.
meRoutes.post(
  '/email-change',
  authGuard,
  emailChangeLimiter,
  validate({ body: emailChangeRequestSchema }),
  asyncHandler(meController.requestEmailChange),
);
meRoutes.post(
  '/email-change/verify',
  forgotPasswordLimiter,
  validate({ body: emailChangeVerifySchema }),
  asyncHandler(meController.verifyEmailChange),
);
meRoutes.delete('/email-change', authGuard, asyncHandler(meController.cancelEmailChange));

// Per-user preferences. PATCH is what the SPA calls; PUT is accepted too.
meRoutes.get('/preferences', authGuard, asyncHandler(meController.getPreferences));
meRoutes.put(
  '/preferences',
  authGuard,
  validate({ body: updatePreferencesSchema }),
  asyncHandler(meController.updatePreferences),
);
meRoutes.patch(
  '/preferences',
  authGuard,
  validate({ body: updatePreferencesSchema }),
  asyncHandler(meController.updatePreferences),
);

// Security — auth sessions. `?status=all` widens the list to the sign-in history
// (revoked + expired), which is why the query is validated rather than ignored.
meRoutes.get(
  '/security/sessions',
  authGuard,
  validate({ query: listSessionsQuery }),
  asyncHandler(meController.listSessions),
);
// Literal path before '/:id'. Revokes every session but the caller's own (spares the
// current one, unlike /auth/logout-all).
meRoutes.post(
  '/security/sessions/revoke-others',
  authGuard,
  asyncHandler(meController.revokeOtherSessions),
);
meRoutes.get(
  '/security/sessions/:id',
  authGuard,
  validate({ params: meIdParam }),
  asyncHandler(meController.getSession),
);
meRoutes.delete(
  '/security/sessions/:id',
  authGuard,
  validate({ params: meIdParam }),
  asyncHandler(meController.revokeSession),
);

// Security — API keys.
meRoutes.get('/security/api-keys', authGuard, asyncHandler(meController.listApiKeys));
meRoutes.post(
  '/security/api-keys',
  authGuard,
  validate({ body: createApiKeySchema }),
  asyncHandler(meController.createApiKey),
);
meRoutes.delete(
  '/security/api-keys/:id',
  authGuard,
  validate({ params: meIdParam }),
  asyncHandler(meController.revokeApiKey),
);

// Security — two-factor auth (TOTP). Status/enroll are cheap reads/writes; verify,
// disable and regenerate ride `loginLimiter` because they take a code or password and
// are brute-force targets. The literal '/recovery-codes/regenerate' has no ':id' to
// collide with, so ordering among these is unconstrained.
meRoutes.get('/security/mfa/status', authGuard, asyncHandler(meController.mfaStatus));
meRoutes.post('/security/mfa/enroll', authGuard, asyncHandler(meController.mfaEnroll));
meRoutes.post(
  '/security/mfa/verify',
  loginLimiter,
  authGuard,
  validate({ body: mfaVerifySchema }),
  asyncHandler(meController.mfaVerify),
);
meRoutes.post(
  '/security/mfa/disable',
  loginLimiter,
  authGuard,
  validate({ body: mfaPasswordSchema }),
  asyncHandler(meController.mfaDisable),
);
meRoutes.post(
  '/security/mfa/recovery-codes/regenerate',
  loginLimiter,
  authGuard,
  validate({ body: mfaPasswordSchema }),
  asyncHandler(meController.mfaRegenerateRecoveryCodes),
);
