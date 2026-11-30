import { Router } from 'express';
import { asyncHandler } from '@/common/utils/asyncHandler';
import {
  authGuard,
  forgotPasswordLimiter,
  loginLimiter,
  refreshLimiter,
  registerLimiter,
  validate,
  webauthnLoginLimiter,
  webauthnRegisterLimiter,
} from '@/common/middleware';
import { authController } from '@/modules/auth/auth.controller';
import {
  acceptInviteSchema,
  forgotPasswordSchema,
  loginMfaSchema,
  loginSchema,
  logoutSchema,
  refreshSchema,
  registerSchema,
  resetPasswordSchema,
  sessionParamsSchema,
} from '@/modules/auth/auth.schema';
import {
  webauthnCredentialParamsSchema,
  webauthnLoginOptionsSchema,
  webauthnLoginVerifySchema,
  webauthnRegisterOptionsSchema,
  webauthnRegisterVerifySchema,
} from '@/modules/auth/webauthn/webauthn.schema';

/** All routes mount under /api/v1/auth. Per-route rate limits match the reference. */
export const authRoutes = Router();

authRoutes.post('/register', registerLimiter, validate({ body: registerSchema }), asyncHandler(authController.register));
authRoutes.post('/login', loginLimiter, validate({ body: loginSchema }), asyncHandler(authController.login));
// Second step when the account has 2FA: exchange the challenge token + code for a session.
authRoutes.post('/login/mfa', loginLimiter, validate({ body: loginMfaSchema }), asyncHandler(authController.loginMfa));
// Staff-only sign-in for the platform operations console. Same body as /login; 403s a
// non-staff user rather than issuing a token that every /platform/* route would refuse.
authRoutes.post(
  '/platform-login',
  loginLimiter,
  validate({ body: loginSchema }),
  asyncHandler(authController.platformLogin),
);
authRoutes.post(
  '/platform-login/mfa',
  loginLimiter,
  validate({ body: loginMfaSchema }),
  asyncHandler(authController.platformLoginMfa),
);
authRoutes.post('/refresh', refreshLimiter, validate({ body: refreshSchema }), asyncHandler(authController.refresh));
authRoutes.post('/logout', validate({ body: logoutSchema }), asyncHandler(authController.logout));
authRoutes.post('/logout-all', authGuard, asyncHandler(authController.logoutAll));
authRoutes.post(
  '/forgot-password',
  forgotPasswordLimiter,
  validate({ body: forgotPasswordSchema }),
  asyncHandler(authController.forgotPassword),
);
// Same budget as /accept-invite, the other public credential-redemption route: the
// opaque token isn't guessable, but every attempt costs a bcrypt hash.
authRoutes.post(
  '/reset-password',
  registerLimiter,
  validate({ body: resetPasswordSchema }),
  asyncHandler(authController.resetPassword),
);
authRoutes.post(
  '/accept-invite',
  registerLimiter,
  validate({ body: acceptInviteSchema }),
  asyncHandler(authController.acceptInvite),
);
// ── Biometric sign-in (WebAuthn / passkeys) ──────────────────────────────────
//
// Enrolment is AUTHENTICATED: a passkey is an extra way into an account that already
// exists, never the thing that creates one, so email + password stays the only route to a
// first credential. Sign-in is public and mirrors /login — same token envelope, same
// refresh cookie, same session row, differing only in `login_method`.
authRoutes.post(
  '/webauthn/register/options',
  authGuard,
  webauthnRegisterLimiter,
  validate({ body: webauthnRegisterOptionsSchema }),
  asyncHandler(authController.webauthnRegisterOptions),
);
authRoutes.post(
  '/webauthn/register/verify',
  authGuard,
  webauthnRegisterLimiter,
  validate({ body: webauthnRegisterVerifySchema }),
  asyncHandler(authController.webauthnRegisterVerify),
);
authRoutes.post(
  '/webauthn/login/options',
  webauthnLoginLimiter,
  validate({ body: webauthnLoginOptionsSchema }),
  asyncHandler(authController.webauthnLoginOptions),
);
authRoutes.post(
  '/webauthn/login/verify',
  webauthnLoginLimiter,
  validate({ body: webauthnLoginVerifySchema }),
  asyncHandler(authController.webauthnLoginVerify),
);
authRoutes.get('/webauthn/credentials', authGuard, asyncHandler(authController.webauthnCredentials));
authRoutes.delete(
  '/webauthn/credentials/:id',
  authGuard,
  validate({ params: webauthnCredentialParamsSchema }),
  asyncHandler(authController.webauthnDeleteCredential),
);

authRoutes.get('/sessions', authGuard, asyncHandler(authController.listSessions));
authRoutes.delete(
  '/sessions/:id',
  authGuard,
  validate({ params: sessionParamsSchema }),
  asyncHandler(authController.revokeSession),
);
