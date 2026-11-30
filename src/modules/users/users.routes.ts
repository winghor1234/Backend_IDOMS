import { Router } from 'express';
import { asyncHandler } from '@/common/utils/asyncHandler';
import {
  adminPasswordResetLimiter,
  authGuard,
  registerLimiter,
  requirePermission,
  validate,
} from '@/common/middleware';
import { usersController } from '@/modules/users/users.controller';
import { requireBarcodeWrite } from '@/modules/users/users.barcode-guard';
import {
  acceptInviteSchema,
  assignRoleSchema,
  badgeGenerateSchema,
  inviteUserSchema,
  listUsersQuery,
  memberProfileSchema,
  resendInviteSchema,
  setPasswordSchema,
  setUserStatusSchema,
  updateUserSchema,
  userIdParam,
  userImportBody,
  userImportPreviewBody,
  usernameAvailableQuery,
} from '@/modules/users/users.schema';

/**
 * Changing a staff member's barcode needs this ON TOP of `platform.users.manage` /
 * `platform.users.invite`. Applied via `requireBarcodeWrite`, which inspects the body's
 * `barcode` and only fires on an actual CHANGE — see `users.barcode-guard.ts`.
 */
const PERM_BARCODE = 'platform.users.barcode';

/**
 * Mounted at /api/v1/users. Detail/mutation routes are keyed by USER id (how the
 * admin portal navigates + mutates), resolving the membership within the org.
 * Literal paths are declared BEFORE '/:id' so Express doesn't capture them.
 * Each route composes authGuard → requirePermission(code) → validate(schema) →
 * asyncHandler(controller).
 */
export const usersRoutes = Router();

// ---- Collection + literal paths ----

usersRoutes.get(
  '/',
  authGuard,
  requirePermission('platform.users.read'),
  validate({ query: listUsersQuery }),
  asyncHandler(usersController.list),
);

// Aggregate counts for the Users page stat cards + tab badges. Declared before '/:id'.
usersRoutes.get(
  '/stats',
  authGuard,
  requirePermission('platform.users.read'),
  asyncHandler(usersController.stats),
);

// Root invite — kept for the e2e test; returns the same InviteIssued shape as /invite.
usersRoutes.post(
  '/',
  authGuard,
  requirePermission('platform.users.invite'),
  validate({ body: inviteUserSchema }),
  requireBarcodeWrite(PERM_BARCODE),
  asyncHandler(usersController.invite),
);

usersRoutes.post(
  '/invite',
  authGuard,
  requirePermission('platform.users.invite'),
  validate({ body: inviteUserSchema }),
  requireBarcodeWrite(PERM_BARCODE),
  asyncHandler(usersController.invite),
);

// The Add staff form's live "is this username free?" — invite-gated, like the form itself.
// Declared before '/:id' so Express doesn't capture it.
usersRoutes.get(
  '/username-available',
  authGuard,
  requirePermission('platform.users.invite'),
  validate({ query: usernameAvailableQuery }),
  asyncHandler(usersController.usernameAvailable),
);

usersRoutes.post(
  '/resend-invite',
  authGuard,
  requirePermission('platform.users.invite'),
  validate({ body: resendInviteSchema }),
  asyncHandler(usersController.resendInviteByBody),
);

// Excel import: the browser parses + templates the .xlsx, so these only invite from JSON rows.
// `/import/preview` is a read-only dry run over the WHOLE file; `/import` commits ONE CHUNK.
// The preview carries the same guard as the commit deliberately — a dry run must never be more
// permissive than the write it predicts, and the commit is literally N× POST /users/invite.
// Declared here, with the other literals, so a future GET /users/import can never be captured
// by GET '/:id'.
// ⚠ The ONLY two routes in this file that return the { success, message, data } envelope —
// see the note on usersController.importPreview.
usersRoutes.post(
  '/import/preview',
  authGuard,
  requirePermission('platform.users.invite'),
  validate({ body: userImportPreviewBody }),
  asyncHandler(usersController.importPreview),
);

usersRoutes.post(
  '/import',
  authGuard,
  requirePermission('platform.users.invite'),
  validate({ body: userImportBody }),
  asyncHandler(usersController.import),
);

// Public — the invitee is not authenticated yet; mirrors POST /auth/accept-invite.
usersRoutes.post(
  '/accept-invite',
  registerLimiter,
  validate({ body: acceptInviteSchema }),
  asyncHandler(usersController.acceptInvite),
);

// ---- Member-scoped routes ('/:id' == USER id) ----

usersRoutes.get(
  '/:id',
  authGuard,
  requirePermission('platform.users.read'),
  validate({ params: userIdParam }),
  asyncHandler(usersController.get),
);

usersRoutes.patch(
  '/:id',
  authGuard,
  requirePermission('platform.users.manage'),
  validate({ params: userIdParam, body: updateUserSchema }),
  asyncHandler(usersController.update),
);

usersRoutes.delete(
  '/:id',
  authGuard,
  requirePermission('platform.users.remove'),
  validate({ params: userIdParam }),
  asyncHandler(usersController.remove),
);

usersRoutes.put(
  '/:id/profile',
  authGuard,
  requirePermission('platform.users.manage'),
  validate({ params: userIdParam, body: memberProfileSchema }),
  requireBarcodeWrite(PERM_BARCODE),
  asyncHandler(usersController.updateProfile),
);

// ── Staff badge (barcode + QR scan credential) ──────────────────────────────
// Generate mints or re-mints, regenerate rotates the token only, get 404s until one exists.
// All three gated on the barcode code, not `.manage` —
// issuing a scan credential is the same blast radius as changing the barcode itself.

usersRoutes.get(
  '/:id/badge',
  authGuard,
  requirePermission(PERM_BARCODE),
  validate({ params: userIdParam }),
  asyncHandler(usersController.getBadge),
);

usersRoutes.post(
  '/:id/badge',
  authGuard,
  requirePermission(PERM_BARCODE),
  validate({ params: userIdParam, body: badgeGenerateSchema }),
  asyncHandler(usersController.generateBadge),
);

usersRoutes.post(
  '/:id/badge/regenerate',
  authGuard,
  requirePermission(PERM_BARCODE),
  validate({ params: userIdParam }),
  asyncHandler(usersController.regenerateBadge),
);

usersRoutes.post(
  '/:id/role',
  authGuard,
  requirePermission('platform.users.manage'),
  validate({ params: userIdParam, body: assignRoleSchema }),
  asyncHandler(usersController.assignRole),
);

usersRoutes.post(
  '/:id/deactivate',
  authGuard,
  requirePermission('platform.users.manage'),
  validate({ params: userIdParam }),
  asyncHandler(usersController.deactivate),
);

usersRoutes.post(
  '/:id/activate',
  authGuard,
  requirePermission('platform.users.manage'),
  validate({ params: userIdParam }),
  asyncHandler(usersController.activate),
);

// Org-scoped status (activate / deactivate / suspend) — the SPA uses this over
// activate/deactivate so status stays org-scoped (member.status) rather than global.
usersRoutes.post(
  '/:id/status',
  authGuard,
  requirePermission('platform.users.manage'),
  validate({ params: userIdParam, body: setUserStatusSchema }),
  asyncHandler(usersController.setStatus),
);

usersRoutes.post(
  '/:id/reset-mfa',
  authGuard,
  requirePermission('platform.users.manage'),
  validate({ params: userIdParam }),
  asyncHandler(usersController.resetMfa),
);

usersRoutes.post(
  '/:id/send-password-reset',
  authGuard,
  adminPasswordResetLimiter,
  requirePermission('platform.users.manage'),
  validate({ params: userIdParam }),
  asyncHandler(usersController.sendPasswordReset),
);

// An admin sets a managed member's password (the managed-account rule is in the service).
// Same limiter as the reset link: both hand an admin a way into someone else's account.
usersRoutes.post(
  '/:id/set-password',
  authGuard,
  adminPasswordResetLimiter,
  requirePermission('platform.users.manage'),
  validate({ params: userIdParam, body: setPasswordSchema }),
  asyncHandler(usersController.setPassword),
);

// Original variant — :id is the MEMBERSHIP id (the SPA uses POST /resend-invite instead).
usersRoutes.post(
  '/:id/resend-invite',
  authGuard,
  requirePermission('platform.users.invite'),
  validate({ params: userIdParam }),
  asyncHandler(usersController.resendInvite),
);
