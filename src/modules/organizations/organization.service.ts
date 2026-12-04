import { unlink } from 'node:fs/promises';
import type { Organization } from '@/generated/prisma/client';
import { env } from '@/config/env';
import { MemberStatus, OrganizationStatus, UserStatus } from '@/config/constants';
import {
  BadRequestError,
  ForbiddenError,
  MembershipInactiveError,
  NotFoundError,
  OrganizationArchivedError,
  OrganizationSuspendedError,
  UnauthorizedError,
} from '@/common/errors';
import { signAccessToken } from '@/common/utils/token';
import type { AuthContext } from '@/common/types/context';
import { AUDIT_ENTITY, diffRecords, recordAudit } from '@/common/audit';
import { AuditAction } from '@/generated/prisma/client';
import { getStorage } from '@/infra/storage';
import { isInternalAvatarKey, resolveAvatarUrl } from '@/infra/storage/avatar';
import {
  type OrganizationProfilePatch,
  type OrganizationRepository,
  organizationRepository,
} from '@/modules/organizations/organization.repository';
import type {
  CreateOrganizationInput,
  UpdateOrganizationInput,
} from '@/modules/organizations/organization.schema';
import type { OrganizationDetailView } from '@/modules/organizations/organization.types';

interface CreatedOrgResponse {
  organization: {
    id: bigint;
    name: string;
    slug: string;
    logo_url: string | null;
    currency_code: string;
    locale: string;
    timezone: string;
  };
  access_token: string;
  token_type: 'bearer';
  expires_in: number;
}

/**
 * Throws unless the org is open for business. Pure and exported so the gate's rules can
 * be tested without a database — this is the single predicate that can lock every
 * customer out of the product, so it earns its own tests.
 */
export function assertOrgAccessible(org: Pick<Organization, 'status' | 'deleted_at'>): void {
  // Soft-deleted rows are normally filtered out by the repository before we get here;
  // treating one as archived rather than falling through is defence in depth.
  if (org.deleted_at || org.status === OrganizationStatus.ARCHIVED) {
    throw new OrganizationArchivedError();
  }
  if (org.status === OrganizationStatus.SUSPENDED) {
    throw new OrganizationSuspendedError();
  }
}

/**
 * The org's access state as one value for the wire.
 *
 * Collapses what used to be a third, private vocabulary. `toDetail` previously derived
 * `DELETED`/`PENDING_DELETION`/`ACTIVE` from the deleted_at/deletion_scheduled_at
 * timestamps — words that appear nowhere in OrganizationStatus, and which in practice
 * were always 'ACTIVE' because nothing ever wrote either column. Now there is one
 * vocabulary end to end: the enum. `deletion_scheduled_at` remains a separate field
 * (it answers *when* the purge is due, not *what state* the org is in).
 */
export function toAccessStatus(
  org: Pick<Organization, 'status' | 'deleted_at'>,
): OrganizationStatus {
  return org.deleted_at ? OrganizationStatus.ARCHIVED : org.status;
}

// /** Options for {@link OrganizationService.loadContext}. */
export interface LoadContextOptions {
  /**
   * Resolve the context even when the org is SUSPENDED/ARCHIVED or the membership is
   * not ACTIVE. **Only `GET /me` may set this**, and only so a locked-out customer can
   * be told *why*: if `/me` threw, the SPA would treat it as an auth failure and bounce
   * to login, leaving the user in a login loop with no explanation — the worst outcome
   * for the exact person who is about to call support. Every other route must let the
   * gate throw; bypassing it there would hand a suspended tenant a working API.
   */
  bypassAccessGate?: boolean;
}

export class OrganizationService {
  constructor(private readonly repo: OrganizationRepository = organizationRepository) {}

  /**
   * Resolves the full request principal — the Express equivalent of the reference's
   * `get_current_user_and_org`. Enforces, in order: user exists & is ACTIVE platform-wide,
   * token carries an org, membership is accepted (not a pending invite), org exists, the
   * ORG is ACTIVE, and this membership is ACTIVE.
   *
   * The last two are the access gate. It lives here, and only here, because this is the
   * one chokepoint every org-scoped request passes through — putting it on individual
   * routes would mean the next new route silently forgets it. Platform staff never reach
   * it: their tokens carry no org_id, so `/api/v1/platform/*` is unaffected.
   *
   * Suspension therefore takes effect on the NEXT request, with no token rotation or
   * session revocation — the org row is re-read every time, the same way
   * `requirePlatformStaff` gets immediate revocation.
   */
  async loadContext(
    userId: bigint,
    orgId: bigint | null,
    opts: LoadContextOptions = {},
  ): Promise<AuthContext> {
    const user = await this.repo.findUserWithMemberships(userId);
    if (!user || user.status !== UserStatus.ACTIVE) {
      throw new UnauthorizedError('Not authenticated');
    }
    if (!orgId) {
      throw new BadRequestError('No organization in token');
    }
    const membership = user.organization_members.find((m) => m.organization_id === orgId);
    if (!membership || !membership.accepted_at) {
      throw new ForbiddenError('Not a member of this organization or invite pending');
    }
    const organization = await this.repo.findById(orgId);
    if (!organization) {
      throw new NotFoundError('Organization not found');
    }
    if (!opts.bypassAccessGate) {
      assertOrgAccessible(organization);
      // Org first, then membership: "the whole company is suspended" is the more general
      // truth and the more useful thing to be told. Reporting a personal access problem
      // to someone whose entire org is locked would send them chasing the wrong fix.
      if (membership.status !== MemberStatus.ACTIVE) {
        throw new MembershipInactiveError();
      }
    }
    return { user, organization, membership };
  }

  /**
   * Full org profile for GET /organizations/me (already-loaded row → no re-fetch).
   *
   * Async purely because of the logo: `logo_url` holds a storage KEY, which has to be
   * signed per request or the client gets a 403 the moment the previous signature
   * expires. See {@link resolveAvatarUrl} — it also rescues rows that still hold a
   * long-dead presigned URL from before this column had a re-sign path.
   */
  async toDetail(org: Organization): Promise<OrganizationDetailView> {
    return {
      id: org.id,
      name: org.name,
      slug: org.slug,
      logo_url: await resolveAvatarUrl(org.logo_url),
      brand_color: org.brand_color,
      timezone: org.timezone,
      locale: org.locale,
      currency_code: org.currency_code,
      vat_rate_bps: org.vat_rate_bps,
      prices_include_vat: org.prices_include_vat,
      business_legal_name: org.business_legal_name,
      vat_id: org.vat_id,
      billing_email: org.billing_email,
      billing_address: null, // no column in this schema
      support_tier: org.support_tier,
      status: toAccessStatus(org),
      status_reason: org.status_reason,
      status_changed_at: org.status_changed_at?.toISOString() ?? null,
      deletion_scheduled_at: org.deletion_scheduled_at?.toISOString() ?? null,
      created_at: org.created_at.toISOString(),
    };
  }

  // ── Profile (gated on `platform.organizations.manage`) ───────────────────────

  /**
   * PATCH /organizations/me. Load-before → sparse build → diff → audit, the same shape as
   * `CurrenciesService.update`, and this module's FIRST audited write.
   *
   * What the caller may NOT touch is enforced twice over: `updateOrganizationSchema`
   * strips it off the wire, and {@link OrganizationProfilePatch} makes it a type error
   * downstream. See the schema's docblock for why each exclusion is there.
   */
  async updateProfile(
    organizationId: bigint,
    input: UpdateOrganizationInput,
  ): Promise<OrganizationDetailView> {
    const before = await this.repo.findById(organizationId);
    if (!before) throw new NotFoundError('Organization not found');

    const data: OrganizationProfilePatch = {};
    const assign = <K extends keyof OrganizationProfilePatch & keyof UpdateOrganizationInput>(
      key: K,
    ) => {
      if (input[key] !== undefined) data[key] = input[key] as OrganizationProfilePatch[K];
    };
    assign('name');
    assign('business_legal_name');
    assign('brand_color');
    assign('timezone');
    assign('locale');
    assign('vat_rate_bps');
    assign('prices_include_vat');
    assign('vat_id');
    assign('billing_email');

    // A body of nothing but stripped keys is a no-op, not an error.
    if (Object.keys(data).length === 0) return this.toDetail(before);

    const after = await this.repo.updateProfile(organizationId, data);

    // `only` is the patch's own keys: `after` is the whole row, and without it every
    // untouched column would read as a change.
    const changes = diffRecords(before, after, { only: Object.keys(data) });
    // Saving a form without altering anything is not an event. The SPA disables Save until
    // the form is dirty, but "dirty" is not "different" — retyping the same name is both.
    if (changes.length > 0) {
      recordAudit({
        action: AuditAction.UPDATE,
        entityType: AUDIT_ENTITY.ORGANIZATION,
        entityId: after.id,
        // The presenter injects this as `record`, so the summary reads
        // "Somchai edited Dok Champa" with no summaryParams of our own.
        entityLabel: after.name,
        changes,
        summaryKey: 'audit.summary.updated',
      });
    }
    return this.toDetail(after);
  }

  // ── Logo (org branding; gated on `platform.branding.manage`) ─────────────────

  /**
   * Store the image on a fresh key, move the `logo_url` pointer, THEN best-effort delete
   * the previous object — the same ordering as the user avatar (`me.service`), and for
   * the same reason: a crash can never orphan the LIVE logo, and a cached URL can't
   * resurrect a replaced one.
   *
   * Deletion only touches OUR keys. A logo a platform staffer set to an absolute URL
   * (`platform-admin` can write one) belongs to somebody else's host and is left alone.
   *
   * Format is already gated twice by `uploadSingle` — the MIME allowlist, then the WebP
   * re-encode — so the only thing left to rule out is the non-image that allowlist also
   * permits: PDF.
   */
  async uploadLogo(
    organizationId: bigint,
    file: Express.Multer.File,
  ): Promise<OrganizationDetailView> {
    const storage = getStorage();
    try {
      if (!file.mimetype.startsWith('image/')) {
        throw new BadRequestError('Logo must be an image');
      }
      const existing = await this.repo.findById(organizationId);
      if (!existing) throw new NotFoundError('Organization not found');
      const previous = existing.logo_url;
      const stored = await storage.save({
        tmpPath: file.path,
        originalName: file.originalname,
        contentType: file.mimetype,
        size: file.size,
        keyPrefix: `org-logos/${organizationId}`,
      });
      const org = await this.repo.updateLogo(organizationId, stored.key);
      if (isInternalAvatarKey(previous) && previous !== stored.key) {
        await storage.delete(previous).catch(() => undefined);
      }
      return this.toDetail(org);
    } finally {
      await unlink(file.path).catch(() => undefined);
    }
  }

  /** DELETE /organizations/me/logo — clear the pointer, then best-effort delete our object. */
  async deleteLogo(organizationId: bigint): Promise<OrganizationDetailView> {
    const existing = await this.repo.findById(organizationId);
    if (!existing) throw new NotFoundError('Organization not found');
    const previous = existing.logo_url;
    const org = await this.repo.updateLogo(organizationId, null);
    if (isInternalAvatarKey(previous)) {
      await getStorage()
        .delete(previous)
        .catch(() => undefined);
    }
    return this.toDetail(org);
  }

  /** Branches a member may operate: owners see all active branches; others see their assigned set. */

  /**
   * Onboarding: create an org, make the caller Owner, and mint a fresh access token
   * carrying the new org_id so the SPA is immediately in-org (paired with the
   * repository repointing the caller's existing org-less sessions).
   */
  async createOrganization(
    userId: bigint,
    input: CreateOrganizationInput,
    sessionId: bigint | null = null,
  ): Promise<CreatedOrgResponse> {
    const org = await this.repo.createOrganizationWithOwner(userId, input);
    return {
      organization: {
        id: org.id,
        name: org.name,
        slug: org.slug,
        logo_url: org.logo_url,
        currency_code: org.currency_code,
        locale: org.locale,
        timezone: org.timezone,
      },
      // Carry the caller's `sid` across: a token minted without one is invisible to the
      // session check in `authGuard`, i.e. a device that could not be signed out.
      access_token: signAccessToken(userId, org.id, sessionId),
      token_type: 'bearer',
      expires_in: env.accessTtlSec,
    };
  }
}

export const organizationService = new OrganizationService();
