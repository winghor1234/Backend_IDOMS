import { Router } from 'express';
import { asyncHandler } from '@/common/utils/asyncHandler';
import { authGuard, loadUserOrg, requirePermission, validate } from '@/common/middleware';
import { uploadSingle } from '@/common/middleware/upload';
import { organizationController } from '@/modules/organizations/organization.controller';
import {
  createOrganizationSchema,
  updateOrganizationSchema,
} from '@/modules/organizations/organization.schema';

/** Mounted at /api/v1/organizations. */
export const organizationRoutes = Router();

// Onboarding: authGuard ONLY — the caller has no org yet, so loadUserOrg would 400.
organizationRoutes.post(
  '/',
  authGuard,
  validate({ body: createOrganizationSchema }),
  asyncHandler(organizationController.create),
);

organizationRoutes.get(
  '/current',
  authGuard,
  loadUserOrg,
  asyncHandler(async (req, res) => organizationController.current(req, res)),
);

// Full org profile consumed by the admin-portal (usePlatformOrganizationQuery).
organizationRoutes.get(
  '/me',
  authGuard,
  loadUserOrg,
  asyncHandler(async (req, res) => organizationController.me(req, res)),
);

/**
 * Self-service profile edit. Gated on `platform.organizations.manage` (Owner/Admin/Manager)
 * rather than `platform.branding.manage` — brand colour rides along, but VAT rate and
 * billing email are not branding, and an org that delegated its logo has not thereby
 * delegated its tax identity.
 */
organizationRoutes.patch(
  '/me',
  authGuard,
  loadUserOrg,
  requirePermission('platform.organizations.manage'),
  validate({ body: updateOrganizationSchema }),
  asyncHandler(organizationController.updateMe),
);

// Org logo — multipart replace / remove. Org-scoped branding, so unlike the self-service
// avatar this is gated: `platform.branding.manage` (Owner/Admin), not `platform.files.upload`
// — the logo is not a File row, it has its own key lifecycle on the org.
organizationRoutes.post(
  '/me/logo',
  authGuard,
  loadUserOrg,
  requirePermission('platform.branding.manage'),
  uploadSingle('file'),
  asyncHandler(organizationController.uploadLogo),
);

organizationRoutes.delete(
  '/me/logo',
  authGuard,
  loadUserOrg,
  requirePermission('platform.branding.manage'),
  asyncHandler(organizationController.deleteLogo),
);
