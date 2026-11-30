import { Router } from 'express';
import { asyncHandler } from '@/common/utils/asyncHandler';
import { adminPasswordResetLimiter, authGuard, validate } from '@/common/middleware';
import { uploadSingle } from '@/common/middleware/upload';
import { requirePlatformStaff } from '@/modules/platform-admin/require-platform-staff';
import { requireStaffRole } from '@/modules/platform-admin/require-staff-role';
import { platformAdminController } from '@/modules/platform-admin/platform-admin.controller';
import {
  emailTestPreviewSchema,
  emailTestSendSchema,
  emailNotifyTestSchema,
  notifyEmailConfigSchema,
  notifyWhatsappConfigSchema,
  whatsappDestinationParam,
  whatsappDestinationPatchSchema,
  whatsappDestinationSchema,
  whatsappTestSchema,
  createMemberSchema,
  createOrgSchema,
  inviteStaffSchema,
  listMembersQuery,
  listOrgsQuery,
  memberIdParam,
  memberStatusSchema,
  orgArchiveSchema,
  orgIdParam,
  orgRestoreSchema,
  orgStatusSchema,
  slugAvailableQuery,
  usernameAvailableQuery,
  staffUserIdParam,
  updateMemberSchema,
  updateOrgSchema,
} from '@/modules/platform-admin/platform-admin.schema';

/**
 * Mounted at /api/v1/platform. The platform-STAFF operations console: organizations, their
 * members, staff accounts and notification settings. Every route is gated by
 * `requirePlatformStaff` (the caller's global `is_platform_staff` flag), NOT org RBAC —
 * a customer JWT gets a clean 403. `authGuard` runs first to populate `req.auth`; both
 * are applied router-wide (mirrors the FastAPI router-level `require_platform_staff`
 * default dependency).
 *
 * NB: the dev seed's `owner@demo.test` IS platform staff (`scripts/seed/dev/users.ts`),
 * so it does NOT exercise the 403 path — reach for a different seeded account when
 * testing the gate.
 */
export const platformAdminRoutes = Router();

platformAdminRoutes.use(authGuard, requirePlatformStaff);

// ── Usernames ─────────────────────────────────────────────────────────────────
// Global (usernames are unique across NAFRI), so not under `/orgs/:id` — the org-create
// wizard asks before the org exists.
platformAdminRoutes.get(
  '/users/username-available',
  validate({ query: usernameAvailableQuery }),
  asyncHandler(platformAdminController.usernameAvailable),
);

// ── Staff ─────────────────────────────────────────────────────────────────────
// `/staff/invite` is declared before `/staff/:userId/revoke`; the paths differ in depth
// so there is no shadowing either way.
platformAdminRoutes.get('/staff', asyncHandler(platformAdminController.listStaff));
platformAdminRoutes.post(
  '/staff/invite',
  validate({ body: inviteStaffSchema }),
  asyncHandler(platformAdminController.inviteStaff),
);
platformAdminRoutes.post(
  '/staff/:userId/revoke',
  validate({ params: staffUserIdParam }),
  asyncHandler(platformAdminController.revokeStaff),
);

// ── Orgs (list / create / edit / lifecycle) ───────────────────────────────────
platformAdminRoutes.get(
  '/orgs',
  validate({ query: listOrgsQuery }),
  asyncHandler(platformAdminController.listOrgs),
);
platformAdminRoutes.post(
  '/orgs',
  validate({ body: createOrgSchema }),
  asyncHandler(platformAdminController.createOrg),
);
// Declared before `/orgs/:id` so the literal paths aren't captured as an :id.
platformAdminRoutes.get('/orgs/stats', asyncHandler(platformAdminController.orgStats));
platformAdminRoutes.get(
  '/orgs/slug-available',
  validate({ query: slugAvailableQuery }),
  asyncHandler(platformAdminController.slugAvailable),
);
platformAdminRoutes.get(
  '/orgs/:id',
  validate({ params: orgIdParam }),
  asyncHandler(platformAdminController.getOrg),
);
platformAdminRoutes.patch(
  '/orgs/:id',
  validate({ params: orgIdParam, body: updateOrgSchema }),
  asyncHandler(platformAdminController.updateOrg),
);

// Staff-scoped logo upload — the self-serve `POST /organizations/me/logo` requires the
// caller to already belong to the org, which platform staff never do for a customer's org.
platformAdminRoutes.post(
  '/orgs/:id/logo',
  validate({ params: orgIdParam }),
  uploadSingle('file'),
  asyncHandler(platformAdminController.uploadOrgLogo),
);
platformAdminRoutes.delete(
  '/orgs/:id/logo',
  validate({ params: orgIdParam }),
  asyncHandler(platformAdminController.deleteOrgLogo),
);


// Read-only — real Role rows for the invite / change-role / role-filter dropdowns.
// Excludes Owner (an ownership transfer, not a role assignment) and inactive roles.
platformAdminRoutes.get(
  '/orgs/:id/roles',
  validate({ params: orgIdParam }),
  asyncHandler(platformAdminController.listOrgRoles),
);

// Danger zone — restricted to the `owner` staff tier, not just any staffer.
platformAdminRoutes.post(
  '/orgs/:id/status',
  requireStaffRole('owner'),
  validate({ params: orgIdParam, body: orgStatusSchema }),
  asyncHandler(platformAdminController.setOrgStatus),
);
platformAdminRoutes.post(
  '/orgs/:id/archive',
  requireStaffRole('owner'),
  validate({ params: orgIdParam, body: orgArchiveSchema }),
  asyncHandler(platformAdminController.archiveOrg),
);
platformAdminRoutes.post(
  '/orgs/:id/restore',
  requireStaffRole('owner'),
  validate({ params: orgIdParam, body: orgRestoreSchema }),
  asyncHandler(platformAdminController.restoreOrg),
);

// ── Org members (per-org, staff-scoped) ───────────────────────────────────────
platformAdminRoutes.get(
  '/orgs/:id/members',
  validate({ params: orgIdParam, query: listMembersQuery }),
  asyncHandler(platformAdminController.listOrgMembers),
);
platformAdminRoutes.post(
  '/orgs/:id/members',
  validate({ params: orgIdParam, body: createMemberSchema }),
  asyncHandler(platformAdminController.createOrgMember),
);
platformAdminRoutes.post(
  '/orgs/:id/members/:memberId/status',
  validate({ params: memberIdParam, body: memberStatusSchema }),
  asyncHandler(platformAdminController.setOrgMemberStatus),
);
platformAdminRoutes.post(
  '/orgs/:id/members/:memberId/resend-invite',
  validate({ params: memberIdParam }),
  asyncHandler(platformAdminController.resendOrgMemberInvite),
);
// No `requirePermission`: that guard reads the ORG's RBAC, which an orgless staff JWT never
// carries. Router-wide `requirePlatformStaff` is the gate, same as every sibling here.
platformAdminRoutes.post(
  '/orgs/:id/members/:memberId/send-password-reset',
  adminPasswordResetLimiter,
  validate({ params: memberIdParam }),
  asyncHandler(platformAdminController.sendOrgMemberPasswordReset),
);
platformAdminRoutes.patch(
  '/orgs/:id/members/:memberId',
  validate({ params: memberIdParam, body: updateMemberSchema }),
  asyncHandler(platformAdminController.updateOrgMember),
);
platformAdminRoutes.delete(
  '/orgs/:id/members/:memberId',
  validate({ params: memberIdParam }),
  asyncHandler(platformAdminController.removeOrgMember),
);

// ── Email testing ─────────────────────────────────────────────────────────────
// Rendering and delivering the platform's own transactional templates, so a staffer can
// check what an invite looks like in Lao before a customer receives one.
//
// The split in gating is the point. Rendering is harmless and every staffer doing support
// has a reason to do it, so preview rides on the router-wide `requirePlatformStaff`.
// SENDING puts a message into a stranger's inbox from our sending domain and consumes
// reputation on it, so it is narrowed to owner/operator.
platformAdminRoutes.get(
  '/email-tests/templates',
  asyncHandler(platformAdminController.emailTestCatalogue),
);

platformAdminRoutes.post(
  '/email-tests/preview',
  validate({ body: emailTestPreviewSchema }),
  asyncHandler(platformAdminController.previewEmailTest),
);

platformAdminRoutes.post(
  '/email-tests',
  requireStaffRole('owner', 'operator'),
  validate({ body: emailTestSendSchema }),
  asyncHandler(platformAdminController.sendEmailTest),
);

// ── Notification settings ─────────────────────────────────────────────────────
// The SMTP account and the WhatsApp session, moved out of the workers' .env files and into
// `platform_notify_config`. The API only STORES them: the email worker and
// hankha-whatsapp-send read the table themselves, so a worker restarting during an API
// outage still comes up correctly configured.
//
// The gating split follows email-tests. Reading the config is support work — "is mail even
// configured?" is the first question on a ticket about a missing invite. Everything that
// writes, sends, or restarts a session is owner/operator.
//
// GET /whatsapp/qr is in the write tier despite being a read: scanning that QR links a phone
// to the platform's WhatsApp account. It is a credential, not a status indicator.

platformAdminRoutes.get('/notify/config', asyncHandler(platformAdminController.notifyConfig));

platformAdminRoutes.put(
  '/notify/config/email',
  requireStaffRole('owner', 'operator'),
  validate({ body: notifyEmailConfigSchema }),
  asyncHandler(platformAdminController.updateNotifyEmailConfig),
);

platformAdminRoutes.put(
  '/notify/config/whatsapp',
  requireStaffRole('owner', 'operator'),
  validate({ body: notifyWhatsappConfigSchema }),
  asyncHandler(platformAdminController.updateNotifyWhatsappConfig),
);

/** Opens an SMTP connection and authenticates. Sends nothing — hence no recipient. */
platformAdminRoutes.post(
  '/notify/email/test-connection',
  requireStaffRole('owner', 'operator'),
  asyncHandler(platformAdminController.testNotifyEmailConnection),
);

/**
 * The other half: a real send, through the real queue — outbox row, lane, dedupe, breaker,
 * worker, and the worker's own templates. `test-connection` above proves the credentials;
 * this proves delivery, which is the thing anyone actually wants to know after saving an
 * SMTP account. A provider can authenticate happily and still refuse every message.
 *
 * Recipients are restricted the same way the composer's are — staff or an allowlisted
 * domain — because this puts our headers on a message aimed at an address a caller chose.
 */
platformAdminRoutes.post(
  '/notify/email/test',
  requireStaffRole('owner', 'operator'),
  validate({ body: emailNotifyTestSchema }),
  asyncHandler(platformAdminController.sendNotifyEmailTest),
);

platformAdminRoutes.get(
  '/notify/whatsapp/session',
  asyncHandler(platformAdminController.whatsappSession),
);

platformAdminRoutes.get(
  '/notify/whatsapp/qr',
  requireStaffRole('owner', 'operator'),
  asyncHandler(platformAdminController.whatsappQr),
);

platformAdminRoutes.post(
  '/notify/whatsapp/session/restart',
  requireStaffRole('owner', 'operator'),
  asyncHandler(platformAdminController.restartWhatsappSession),
);

platformAdminRoutes.post(
  '/notify/whatsapp/session/logout',
  requireStaffRole('owner', 'operator'),
  asyncHandler(platformAdminController.logoutWhatsappSession),
);

platformAdminRoutes.get(
  '/notify/whatsapp/groups',
  requireStaffRole('owner', 'operator'),
  asyncHandler(platformAdminController.whatsappGroups),
);

// Literal segments before `/:id` — Express matches in registration order, so `/groups`
// declared after a `/:id` route would be swallowed by it.
platformAdminRoutes.get(
  '/notify/whatsapp/destinations',
  asyncHandler(platformAdminController.listWhatsappDestinations),
);

platformAdminRoutes.post(
  '/notify/whatsapp/destinations',
  requireStaffRole('owner', 'operator'),
  validate({ body: whatsappDestinationSchema }),
  asyncHandler(platformAdminController.createWhatsappDestination),
);

platformAdminRoutes.patch(
  '/notify/whatsapp/destinations/:id',
  requireStaffRole('owner', 'operator'),
  validate({ params: whatsappDestinationParam, body: whatsappDestinationPatchSchema }),
  asyncHandler(platformAdminController.updateWhatsappDestination),
);

platformAdminRoutes.delete(
  '/notify/whatsapp/destinations/:id',
  requireStaffRole('owner', 'operator'),
  validate({ params: whatsappDestinationParam }),
  asyncHandler(platformAdminController.deleteWhatsappDestination),
);

/**
 * A real send, through the real queue — outbox row, lane, dedupe, breaker, worker.
 * A direct provider call would prove only that Chromium is running.
 */
platformAdminRoutes.post(
  '/notify/whatsapp/test',
  requireStaffRole('owner', 'operator'),
  validate({ body: whatsappTestSchema }),
  asyncHandler(platformAdminController.sendWhatsappTest),
);
