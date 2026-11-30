import type { Request, Response } from 'express';
import { idOf } from '@/common/http/params';
import { BadRequestError } from '@/common/errors';
import { emailTestsService } from '@/modules/platform-admin/email-tests.service';
import { notifyConfigService } from '@/modules/platform-admin/notify-config.service';
import { membersService } from '@/modules/platform-admin/members.service';
import { organizationsService } from '@/modules/platform-admin/organizations.service';
import { staffService } from '@/modules/platform-admin/staff.service';
import type {
  EmailNotifyTestInput,
  EmailTestPreviewInput,
  EmailTestSendInput,
  NotifyEmailConfigInput,
  NotifyWhatsappConfigInput,
  WhatsappDestinationInput,
  WhatsappDestinationPatchInput,
  WhatsappTestInput,
  ListMembersQuery,
  ListOrgsQuery,
} from '@/modules/platform-admin/platform-admin.schema';

/**
 * Thin controllers for the platform-staff console. Responses are BARE JSON (no
 * envelope), matching the admin SPA's fetch typing. `req.auth` is guaranteed by
 * `authGuard` (runs before `requirePlatformStaff` at the router level), so the actor
 * user id for audit events is `req.auth!.userId`.
 */
const OK = { ok: true } as const;

export const platformAdminController = {
  // ── Orgs (access lifecycle) ─────────────────────────────────────────────────
  async listOrgs(req: Request, res: Response): Promise<void> {
    res.json(await organizationsService.listOrgs(req.query as unknown as ListOrgsQuery));
  },
  async createOrg(req: Request, res: Response): Promise<void> {
    res.status(201).json(await organizationsService.createOrg(req.auth!.userId, req.body));
  },
  async orgStats(_req: Request, res: Response): Promise<void> {
    res.json(await organizationsService.orgStats());
  },
  async slugAvailable(req: Request, res: Response): Promise<void> {
    res.json(await organizationsService.slugAvailable((req.query as { slug: string }).slug));
  },
  /** GET /users/username-available — the org-create owner step's and Add member's live check. */
  async usernameAvailable(req: Request, res: Response): Promise<void> {
    res.json(await membersService.usernameAvailability((req.query as { username: string }).username));
  },
  async getOrg(req: Request, res: Response): Promise<void> {
    res.json(await organizationsService.getOrgDetail(idOf(req, 'id')));
  },
  async updateOrg(req: Request, res: Response): Promise<void> {
    res.json(
      await organizationsService.updateOrg(req.auth!.userId, idOf(req, 'id'), req.body),
    );
  },
  async setOrgStatus(req: Request, res: Response): Promise<void> {
    res.json(
      await organizationsService.setStatus(req.auth!.userId, idOf(req, 'id'), req.body),
    );
  },
  async archiveOrg(req: Request, res: Response): Promise<void> {
    res.json(
      await organizationsService.archive(req.auth!.userId, idOf(req, 'id'), req.body),
    );
  },
  async restoreOrg(req: Request, res: Response): Promise<void> {
    res.json(
      await organizationsService.restore(req.auth!.userId, idOf(req, 'id'), req.body),
    );
  },
  async uploadOrgLogo(req: Request, res: Response): Promise<void> {
    if (!req.file) throw new BadRequestError('No file uploaded (expected multipart field "file")');
    res.json(
      await organizationsService.uploadLogo(req.auth!.userId, idOf(req, 'id'), req.file),
    );
  },
  async deleteOrgLogo(req: Request, res: Response): Promise<void> {
    res.json(await organizationsService.deleteLogo(req.auth!.userId, idOf(req, 'id')));
  },
  async listOrgRoles(req: Request, res: Response): Promise<void> {
    res.json(await organizationsService.listOrgRoles(idOf(req, 'id')));
  },

  // ── Org members (per-org, staff-scoped) ─────────────────────────────────────
  async listOrgMembers(req: Request, res: Response): Promise<void> {
    res.json(
      await membersService.listMembers(
        idOf(req, 'id'),
        req.query as unknown as ListMembersQuery,
      ),
    );
  },
  async createOrgMember(req: Request, res: Response): Promise<void> {
    res
      .status(201)
      .json(await membersService.createMember(req.auth!.userId, idOf(req, 'id'), req.body));
  },
  async updateOrgMember(req: Request, res: Response): Promise<void> {
    res.json(
      await membersService.updateMember(
        req.auth!.userId,
        idOf(req, 'id'),
        idOf(req, 'memberId'),
        req.body,
      ),
    );
  },
  async setOrgMemberStatus(req: Request, res: Response): Promise<void> {
    res.json(
      await membersService.setStatus(
        req.auth!.userId,
        idOf(req, 'id'),
        idOf(req, 'memberId'),
        req.body,
      ),
    );
  },
  async resendOrgMemberInvite(req: Request, res: Response): Promise<void> {
    res.json(
      await membersService.resendInvite(
        req.auth!.userId,
        idOf(req, 'id'),
        idOf(req, 'memberId'),
      ),
    );
  },
  async sendOrgMemberPasswordReset(req: Request, res: Response): Promise<void> {
    res.json(
      await membersService.sendPasswordReset(
        req.auth!.userId,
        idOf(req, 'id'),
        idOf(req, 'memberId'),
      ),
    );
  },
  async removeOrgMember(req: Request, res: Response): Promise<void> {
    res.json(
      await membersService.removeMember(
        req.auth!.userId,
        idOf(req, 'id'),
        idOf(req, 'memberId'),
      ),
    );
  },
  // ── Staff ──────────────────────────────────────────────────────────────────
  async listStaff(_req: Request, res: Response): Promise<void> {
    res.json(await staffService.list());
  },
  async inviteStaff(req: Request, res: Response): Promise<void> {
    res.status(201).json(await staffService.invite(req.body));
  },
  async revokeStaff(req: Request, res: Response): Promise<void> {
    res.json(await staffService.revoke(idOf(req, 'userId'), req.auth!.userId));
  },

  // ── Email testing ──────────────────────────────────────────────────────────
  // Preview is readable by any staffer; the SEND route is role-gated at the router.

  async emailTestCatalogue(_req: Request, res: Response): Promise<void> {
    res.json(await emailTestsService.catalogue());
  },

  async previewEmailTest(req: Request, res: Response): Promise<void> {
    const body = req.body as EmailTestPreviewInput;
    const rendered = await emailTestsService.render(body.template_id, body.locale, body.vars);
    res.json({
      template_id: body.template_id,
      locale: body.locale,
      subject: rendered.subject,
      html: rendered.html,
      text: rendered.text,
    });
  },

  async sendEmailTest(req: Request, res: Response): Promise<void> {
    res.json(await emailTestsService.send(req.body as EmailTestSendInput));
  },
  // ── Notification settings ──────────────────────────────────────────────────
  // Reading the config is support work; every write, every session action and the QR
  // itself are narrowed to owner/operator at the router. The QR is in that list because
  // scanning it grants full control of the WhatsApp account — it is a credential, not a
  // status indicator.

  async notifyConfig(_req: Request, res: Response): Promise<void> {
    res.json(await notifyConfigService.get());
  },

  async updateNotifyEmailConfig(req: Request, res: Response): Promise<void> {
    res.json(await notifyConfigService.updateEmail(req.body as NotifyEmailConfigInput));
  },

  async updateNotifyWhatsappConfig(req: Request, res: Response): Promise<void> {
    res.json(await notifyConfigService.updateWhatsapp(req.body as NotifyWhatsappConfigInput));
  },

  async testNotifyEmailConnection(_req: Request, res: Response): Promise<void> {
    res.json(await notifyConfigService.testEmailConnection());
  },

  async sendNotifyEmailTest(req: Request, res: Response): Promise<void> {
    res.json(await notifyConfigService.sendEmailTest(req.body as EmailNotifyTestInput));
  },

  async whatsappSession(_req: Request, res: Response): Promise<void> {
    res.json(await notifyConfigService.whatsappSession());
  },

  async whatsappQr(_req: Request, res: Response): Promise<void> {
    res.json(await notifyConfigService.whatsappQr());
  },

  async restartWhatsappSession(_req: Request, res: Response): Promise<void> {
    res.json(await notifyConfigService.restartWhatsappSession());
  },

  async logoutWhatsappSession(_req: Request, res: Response): Promise<void> {
    res.json(await notifyConfigService.logoutWhatsappSession());
  },

  async whatsappGroups(_req: Request, res: Response): Promise<void> {
    res.json(await notifyConfigService.whatsappGroups());
  },

  async listWhatsappDestinations(_req: Request, res: Response): Promise<void> {
    res.json(await notifyConfigService.listDestinations());
  },

  async createWhatsappDestination(req: Request, res: Response): Promise<void> {
    res.status(201).json(
      await notifyConfigService.createDestination(req.body as WhatsappDestinationInput),
    );
  },

  async updateWhatsappDestination(req: Request, res: Response): Promise<void> {
    res.json(
      await notifyConfigService.updateDestination(
        idOf(req, 'id'),
        req.body as WhatsappDestinationPatchInput,
      ),
    );
  },

  async deleteWhatsappDestination(req: Request, res: Response): Promise<void> {
    await notifyConfigService.deleteDestination(idOf(req, 'id'));
    res.json(OK);
  },

  async sendWhatsappTest(req: Request, res: Response): Promise<void> {
    res.json(await notifyConfigService.sendWhatsappTest(req.body as WhatsappTestInput));
  },
};
