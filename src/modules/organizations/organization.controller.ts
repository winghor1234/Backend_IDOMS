import type { Request, Response } from 'express';
import { BadRequestError } from '@/common/errors';
import { resolveAvatarUrl } from '@/infra/storage/avatar';
import type { UpdateOrganizationInput } from '@/modules/organizations/organization.schema';
import { organizationService } from '@/modules/organizations/organization.service';

export const organizationController = {
  /** GET /api/v1/organizations/current — the caller's active org (from the token). */
  async current(req: Request, res: Response): Promise<void> {
    const org = req.authContext!.organization;
    res.json({
      id: org.id,
      name: org.name,
      slug: org.slug,
      // Stored as a storage key → signed per request, never served raw.
      logo_url: await resolveAvatarUrl(org.logo_url),
      currency_code: org.currency_code,
      locale: org.locale,
      timezone: org.timezone,
    });
  },

  /** GET /api/v1/organizations/me — the caller's active org, full profile. */
  async me(req: Request, res: Response): Promise<void> {
    res.json(await organizationService.toDetail(req.authContext!.organization));
  },

  /** PATCH /api/v1/organizations/me — the caller edits their own org's profile. */
  async updateMe(req: Request, res: Response): Promise<void> {
    res.json(
      await organizationService.updateProfile(
        req.authContext!.organization.id,
        req.body as UpdateOrganizationInput,
      ),
    );
  },

  /** POST /api/v1/organizations/me/logo — replace the org logo (multipart, field "file"). */
  async uploadLogo(req: Request, res: Response): Promise<void> {
    if (!req.file) throw new BadRequestError('No file uploaded (expected multipart field "file")');
    res.json(await organizationService.uploadLogo(req.authContext!.organization.id, req.file));
  },

  /** DELETE /api/v1/organizations/me/logo — clear the org logo. */
  async deleteLogo(req: Request, res: Response): Promise<void> {
    res.json(await organizationService.deleteLogo(req.authContext!.organization.id));
  },

  /** POST /api/v1/organizations — onboarding: create an org and become its Owner. */
  async create(req: Request, res: Response): Promise<void> {
    res
      .status(201)
      .json(
        await organizationService.createOrganization(req.auth!.userId, req.body, req.auth!.sid),
      );
  },
};
