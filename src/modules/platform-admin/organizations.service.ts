import { unlink } from 'node:fs/promises';
import type { Prisma } from '@/generated/prisma/client';
import { AuditAction, AuditSeverity } from '@/generated/prisma/client';
import { recordAudit } from '@/common/audit';
import { INVITE_TTL_MS, OrganizationStatus } from '@/config/constants';
import { BadRequestError, ConflictError, NotFoundError } from '@/common/errors';
import { hashPassword } from '@/common/utils/password';
import { paginate, type Paginated } from '@/common/utils/pagination';
import { generateOpaqueToken } from '@/access/tokens';
import { buildInviteUrl } from '@/infra/notify/links/invite-link';
import { sendUserInvite } from '@/infra/notify/notify.email';
import { identityRaceError, planAccountProvisioning } from '@/modules/users/account-provisioning';
import { suggestFreeUsername } from '@/modules/users/username-availability';
// Cross-feature on purpose, as in `members.service`: staff act outside any org's RBAC, so the
// tenant-scoped `usersService` is the wrong door; the repository is the shared read.
import { usersRepository } from '@/modules/users/users.repository';
import { withTransaction } from '@/infra/prisma';
import { getStorage } from '@/infra/storage';
import { isInternalAvatarKey, resolveAvatarUrl } from '@/infra/storage/avatar';
import { isReservedOrgSlug } from '@/common/utils/reserved-slugs';
import {
  OrganizationRepository,
  organizationRepository,
  slugify,
} from '@/modules/organizations/organization.repository';
import { toAccessStatus } from '@/modules/organizations/organization.service';
import {
  type PlatformAdminRepository,
  platformAdminRepository,
} from '@/modules/platform-admin/platform-admin.repository';
import type {
  CreateOrgInput,
  ListOrgsQuery,
  OrgArchiveInput,
  OrgRestoreInput,
  OrgStatusInput,
  UpdateOrgInput,
} from '@/modules/platform-admin/platform-admin.schema';
import type {
  AdminOrgCreated,
  AdminOrgDetail,
  AdminOrgListItem,
  AdminOrgRole,
  AdminOrgStats,
  GenericOk,
} from '@/modules/platform-admin/platform-admin.types';

const OK: GenericOk = { ok: true };
/** Grace between archiving and the (out-of-scope) purge. */
const PURGE_GRACE_DAYS = 30;
const MS_PER_DAY = 86_400_000;
const SLUG_SUGGESTION_TRIES = 50;

function addDays(from: Date, days: number): Date {
  return new Date(from.getTime() + days * MS_PER_DAY);
}

/**
 * Staff-facing organization lifecycle: list / detail / create / edit / status / archive /
 * restore, plus slug availability for the create wizard.
 *
 * Every mutation appends an `AuditLog` row via `record()`; the write is best-effort so an
 * audit hiccup never rolls back the action the operator asked for.
 */
export class OrganizationsService {
  constructor(private readonly repo: PlatformAdminRepository = platformAdminRepository) {}

  // ── Read ──────────────────────────────────────────────────────────────────

  async listOrgs(query: ListOrgsQuery): Promise<Paginated<AdminOrgListItem>> {
    const where: Prisma.OrganizationWhereInput = { deleted_at: null };

    // Default view hides ARCHIVED; an explicit access_status (incl. ARCHIVED) overrides.
    // This is the "status <> ARCHIVED negation" the schema's @@index([status, created_at])
    // comment anticipates — Trash is just this list with access_status=ARCHIVED.
    where.status = query.access_status ?? { not: OrganizationStatus.ARCHIVED };

    if (query.search) {
      where.OR = [
        { name: { contains: query.search, mode: 'insensitive' } },
        { slug: { contains: query.search, mode: 'insensitive' } },
      ];
    }

    const [orgs, total] = await Promise.all([
      this.repo.findOrganizations(where, query.offset, query.limit),
      this.repo.countOrganizations(where),
    ]);
    if (orgs.length === 0) return paginate([], total, query);

    const orgIds = orgs.map((o) => o.id);
    // Two batched queries for the whole page — never per-org (the old N+1).
    const memberCounts = await this.repo.orgMemberCounts(orgIds);

    const items = orgs.map(
      (org): AdminOrgListItem => ({
        id: org.id,
        name: org.name,
        slug: org.slug,
        access_status: toAccessStatus(org),
        status_reason: org.status_reason,
        status_changed_at: org.status_changed_at?.toISOString() ?? null,
        deletion_scheduled_at: org.deletion_scheduled_at?.toISOString() ?? null,
        member_count: memberCounts.get(org.id) ?? 0,
        created_at: org.created_at.toISOString(),
      }),
    );

    return paginate(items, total, query);
  }

  /**
   * GET /platform/orgs/stats — the tallies behind the list's clickable stat cards.
   * `total` counts live orgs only (ACTIVE + SUSPENDED) so it lines up with the list's
   * default view, which excludes ARCHIVED; the archived count is surfaced on its own card.
   */
  async orgStats(): Promise<AdminOrgStats> {
    const [byStatus, pendingInvites] = await Promise.all([
      this.repo.orgCountsByStatus(),
      this.repo.countPendingInvites(),
    ]);
    const active = byStatus.get(OrganizationStatus.ACTIVE) ?? 0;
    const suspended = byStatus.get(OrganizationStatus.SUSPENDED) ?? 0;
    return {
      total: active + suspended,
      active,
      suspended,
      archived: byStatus.get(OrganizationStatus.ARCHIVED) ?? 0,
      pending_invites: pendingInvites,
    };
  }

  async getOrgDetail(orgId: bigint): Promise<AdminOrgDetail> {
    const org = await this.repo.findOrg(orgId);
    if (!org) throw new NotFoundError('Organization not found');

    const [memberCount, owner] = await Promise.all([
      this.repo.countOrgMembers(orgId),
      this.repo.findOrgOwner(orgId),
    ]);

    return {
      id: org.id,
      name: org.name,
      slug: org.slug,
      // A tenant-uploaded logo is a storage key; sign it here or the console renders a
      // broken image. A staffer-set absolute URL passes through untouched.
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
      support_tier: org.support_tier,
      access_status: toAccessStatus(org),
      status_reason: org.status_reason,
      status_changed_at: org.status_changed_at?.toISOString() ?? null,
      deletion_scheduled_at: org.deletion_scheduled_at?.toISOString() ?? null,
      created_at: org.created_at.toISOString(),
      member_count: memberCount,
      // No plan caps in this system: `limit` is always null (unlimited).
      quota: {
        users: { used: memberCount, limit: null },
      },
      // Status folded the same way `members.service.toMember` does it: a pending invite
      // outranks everything, then a non-ACTIVE user outranks the membership's own status.
      owner: owner
        ? {
            member_id: owner.id,
            user_id: owner.user_id,
            name: owner.user?.name ?? null,
            email: owner.user?.email ?? null,
            username: owner.user?.username ?? null,
            accepted_at: owner.accepted_at?.toISOString() ?? null,
            status: !owner.accepted_at
              ? 'PENDING'
              : owner.user && owner.user.status !== 'ACTIVE'
                ? owner.user.status
                : owner.status,
          }
        : null,
    };
  }

  /**
   * Slug availability for the wizard's live check. Returns the normalized slug and, when
   * it's taken, the first free suggestion in the `base-2`, `base-3`, … sequence — the
   * same one `createOrgForStaff` would land on, surfaced up front instead of silently.
   */
  async slugAvailable(
    raw: string,
  ): Promise<{ slug: string; available: boolean; suggestion: string }> {
    const base = slugify(raw);
    // A reserved slug is unavailable for the same reason a taken one is, and has to report so
    // HERE too: the wizard's green tick is what an operator trusts, and `nextAvailableSlug`
    // would otherwise silently hand them `admin-2` after they had already accepted `admin`.
    const taken = isReservedOrgSlug(base) || (await organizationRepository.findBySlug(base));
    if (!taken) return { slug: base, available: true, suggestion: base };

    let suggestion = base;
    for (let n = 2; n < SLUG_SUGGESTION_TRIES; n += 1) {
      const candidate = `${base}-${n}`;
      if (!isReservedOrgSlug(candidate) && !(await organizationRepository.findBySlug(candidate))) {
        suggestion = candidate;
        break;
      }
    }
    return { slug: base, available: false, suggestion };
  }

  // ── Create ──────────────────────────────────────────────────────────────────

  async createOrg(actorUserId: bigint, input: CreateOrgInput): Promise<AdminOrgCreated> {
    // Canonical already (zod): trimmed + lowercased, blank → null. At least one is set.
    const email = input.owner.email ?? null;
    const username = input.owner.username ?? null;
    const [existing, byUsername] = await Promise.all([
      email ? this.repo.findUserByEmail(email) : null,
      username ? usersRepository.findUserByUsername(username) : null,
    ]);

    if (existing?.deleted_at) {
      throw new ConflictError(
        'That email belongs to a deleted account and cannot own an organization',
      );
    }
    // Credential resolution — the shared table. An existing account is NEVER given a
    // staff-set password (that would be a silent credential reset), so it's always routed
    // to an invite it accepts with its own password. A brand-new account may take either path.
    const provision = planAccountProvisioning({
      email,
      username,
      credential: input.owner.credential,
      byEmail: existing,
      byUsername,
      usernameSuggestion:
        username && byUsername && !existing
          ? await suggestFreeUsername(usersRepository, username, input.slug ?? null, username)
          : null,
    });

    let passwordHash: string | null = null;
    let tempPassword: string | null = null;
    let invitationTokenHash: string | null = null;
    let rawToken: string | null = null;
    let invitationExpiresAt: Date | null = null;
    if (provision.kind === 'create' && provision.withPassword) {
      tempPassword = input.owner.password ?? null;
      passwordHash = tempPassword ? await hashPassword(tempPassword) : null;
    } else {
      ({ token: rawToken, hash: invitationTokenHash } = generateOpaqueToken());
      invitationExpiresAt = new Date(Date.now() + INVITE_TTL_MS);
    }

    const inviteUrl = rawToken ? buildInviteUrl(rawToken) : null;

    // Org creation and the owner-invite dispatch are one atomic unit (see
    // `notify.email.ts`'s docblock): a failed send now aborts the whole transaction
    // instead of leaving a committed org whose owner has no activating email in flight.
    // "Copy the link" (the raw token returned below) still covers a bounced mailbox at
    // DELIVERY time — it no longer covers a failure to even queue the invite, and that
    // kind of failure means something is actually wrong (bad locale data, a lost DB
    // connection), not a mail-provider hiccup worth shrugging off.
    //
    // `createOrgForStaff` opens its own `$transaction`; constructing it with this `tx`
    // turns that inner call into a savepoint of the outer one rather than a second,
    // independent transaction.
    const result = await withTransaction(async (tx, { afterCommit }) => {
      const created = await new OrganizationRepository(tx).createOrgForStaff({
        input: {
          name: input.name,
          slug: input.slug,
          currency_code: input.currency_code,
          locale: input.locale,
          timezone: input.timezone,
          vat_rate_bps: input.vat_rate_bps,
          prices_include_vat: input.prices_include_vat,
          vat_id: input.vat_id,
        },
        actorUserId,
        owner: {
          email,
          username,
          name: input.owner.name ?? null,
          passwordHash,
          mustChangePassword: input.owner.must_change_password ?? true,
          invitationTokenHash,
          invitationExpiresAt,
        },
      });

      // A username-only owner has no inbox: the link is handed over from the success panel.
      if (rawToken && inviteUrl && invitationExpiresAt && email) {
        await sendUserInvite(
          {
            to: email,
            inviteUrl,
            organizationName: created.org.name,
            expiresAt: invitationExpiresAt,
            isOwner: true,
            // Brand-new owner, so no preferences row yet — this lands on the ORG locale,
            // read through this same transaction so it sees the row created above.
            organizationId: created.org.id,
          },
          { tx, afterCommit },
        );
      }

      return created;
    }).catch((e: unknown) => {
      // A concurrent create took the owner's username/email after the check above.
      throw identityRaceError(e) ?? e;
    });

    // Recorded only now that the org — and, when one was due, its invite — have actually
    // committed. Recording it earlier, alongside the write, would audit an org creation
    // that a later invite failure had just rolled back.
    this.record(actorUserId, {
      organization_id: result.org.id,
      action: AuditAction.CREATE,
      entity_id: result.org.id,
      new_value: {
        name: result.org.name,
        slug: result.org.slug,
        owner_email: email,
        owner_username: username,
        owner_existing: result.ownerExisting,
        credential: rawToken ? 'invite' : 'password',
      },
    });

    return {
      organization: {
        id: result.org.id,
        name: result.org.name,
        slug: result.org.slug,
        currency_code: result.org.currency_code,
        locale: result.org.locale,
        timezone: result.org.timezone,
      },
      owner: {
        user_id: result.ownerUserId,
        email,
        username,
        existing_account: result.ownerExisting,
      },
      invite_token: rawToken,
      invite_url: inviteUrl,
      invitation_expires_at: invitationExpiresAt?.toISOString() ?? null,
      invite_emailed: rawToken !== null && email !== null,
      temp_password: tempPassword,
    };
  }

  // ── Mutations ─────────────────────────────────────────────────────────────

  async updateOrg(
    actorUserId: bigint,
    orgId: bigint,
    input: UpdateOrgInput,
  ): Promise<AdminOrgDetail> {
    const org = await this.repo.findOrg(orgId);
    if (!org || org.deleted_at) throw new NotFoundError('Organization not found');

    const data: Prisma.OrganizationUncheckedUpdateInput = {};
    const assign = <K extends keyof UpdateOrgInput>(
      key: K,
      col: keyof Prisma.OrganizationUncheckedUpdateInput,
    ) => {
      if (input[key] !== undefined) (data as Record<string, unknown>)[col as string] = input[key];
    };
    assign('name', 'name');
    assign('logo_url', 'logo_url');
    assign('brand_color', 'brand_color');
    assign('timezone', 'timezone');
    assign('locale', 'locale');
    assign('currency_code', 'currency_code');
    assign('vat_rate_bps', 'vat_rate_bps');
    assign('prices_include_vat', 'prices_include_vat');
    assign('billing_email', 'billing_email');
    assign('business_legal_name', 'business_legal_name');
    assign('vat_id', 'vat_id');
    assign('support_tier', 'support_tier');

    await this.repo.updateOrganization(orgId, data);
    this.record(actorUserId, {
      organization_id: orgId,
      action: AuditAction.UPDATE,
      entity_id: orgId,
      new_value: { ...(data as Record<string, unknown>), reason: input.reason ?? null },
    });
    return this.getOrgDetail(orgId);
  }

  /**
   * Staff-scoped logo upload. The self-serve `POST /organizations/me/logo` requires the
   * caller to already be a member of the org (`loadUserOrg`), which platform staff never
   * are for a customer's org — hence this separate, id-keyed pair, mirroring
   * `organization.service.ts`'s `uploadLogo`/`deleteLogo` logic exactly.
   */
  async uploadLogo(
    actorUserId: bigint,
    orgId: bigint,
    file: Express.Multer.File,
  ): Promise<AdminOrgDetail> {
    const storage = getStorage();
    try {
      if (!file.mimetype.startsWith('image/')) throw new BadRequestError('Logo must be an image');
      const existing = await organizationRepository.findById(orgId);
      if (!existing) throw new NotFoundError('Organization not found');
      const previous = existing.logo_url;
      const stored = await storage.save({
        tmpPath: file.path,
        originalName: file.originalname,
        contentType: file.mimetype,
        size: file.size,
        keyPrefix: `org-logos/${orgId}`,
      });
      await organizationRepository.updateLogo(orgId, stored.key);
      if (isInternalAvatarKey(previous) && previous !== stored.key) {
        await storage.delete(previous).catch(() => undefined);
      }
      this.record(actorUserId, {
        organization_id: orgId,
        action: AuditAction.UPDATE,
        entity_id: orgId,
        new_value: { logo_url: 'replaced' },
      });
      return this.getOrgDetail(orgId);
    } finally {
      await unlink(file.path).catch(() => undefined);
    }
  }

  async deleteLogo(actorUserId: bigint, orgId: bigint): Promise<AdminOrgDetail> {
    const existing = await organizationRepository.findById(orgId);
    if (!existing) throw new NotFoundError('Organization not found');
    const previous = existing.logo_url;
    await organizationRepository.updateLogo(orgId, null);
    if (isInternalAvatarKey(previous)) {
      await getStorage()
        .delete(previous)
        .catch(() => undefined);
    }
    this.record(actorUserId, {
      organization_id: orgId,
      action: AuditAction.UPDATE,
      entity_id: orgId,
      new_value: { logo_url: null },
    });
    return this.getOrgDetail(orgId);
  }


  /**
   * Real Role rows for the invite / change-role / role-filter dropdowns — replaces the
   * admin SPA's old hardcoded seed-slug list, which the bigint zId() validator always
   * rejected. Excludes Owner and inactive roles.
   */
  async listOrgRoles(orgId: bigint): Promise<AdminOrgRole[]> {
    const org = await this.repo.findOrg(orgId);
    if (!org) throw new NotFoundError('Organization not found');
    return this.repo.findOrgRoles(orgId);
  }

  /** Move between ACTIVE and SUSPENDED. Suspension bites on the org's next request. */
  async setStatus(actorUserId: bigint, orgId: bigint, input: OrgStatusInput): Promise<GenericOk> {
    const org = await this.repo.findOrg(orgId);
    if (!org || org.deleted_at) throw new NotFoundError('Organization not found');
    if (org.status === OrganizationStatus.ARCHIVED) {
      throw new BadRequestError('Restore the organization before changing its status');
    }
    if (org.status === input.status) return OK; // idempotent no-op

    await this.repo.updateOrganization(orgId, {
      status: input.status,
      status_reason: input.reason,
      status_changed_at: new Date(),
      status_changed_by_id: actorUserId,
    });
    this.record(actorUserId, {
      organization_id: orgId,
      action: AuditAction.UPDATE,
      entity_id: orgId,
      old_value: { status: org.status },
      new_value: { status: input.status, reason: input.reason },
    });
    return OK;
  }

  /** Archive = soft lifecycle end: ARCHIVED + a scheduled purge date. Reversible via restore. */
  async archive(actorUserId: bigint, orgId: bigint, input: OrgArchiveInput): Promise<GenericOk> {
    const org = await this.repo.findOrg(orgId);
    if (!org || org.deleted_at) throw new NotFoundError('Organization not found');
    if (org.status === OrganizationStatus.ARCHIVED) return OK;

    await this.repo.updateOrganization(orgId, {
      status: OrganizationStatus.ARCHIVED,
      status_reason: input.reason,
      status_changed_at: new Date(),
      status_changed_by_id: actorUserId,
      deletion_scheduled_at: addDays(new Date(), PURGE_GRACE_DAYS),
    });
    this.record(actorUserId, {
      organization_id: orgId,
      action: AuditAction.ARCHIVE,
      entity_id: orgId,
      old_value: { status: org.status },
      new_value: { status: OrganizationStatus.ARCHIVED, reason: input.reason },
      // ARCHIVE was the one emitted action carrying no summary key, so the org saw the generic
      // "archived organization" sentence and never the reason it was archived for.
      entity_label: org.name,
      summary_key: 'audit.summary.archived',
      summary_params: { item: org.name, reason: input.reason ?? null },
    });
    return OK;
  }

  async restore(actorUserId: bigint, orgId: bigint, input: OrgRestoreInput): Promise<GenericOk> {
    const org = await this.repo.findOrg(orgId);
    if (!org || org.deleted_at) throw new NotFoundError('Organization not found');
    if (org.status !== OrganizationStatus.ARCHIVED) {
      throw new BadRequestError('Only an archived organization can be restored');
    }

    await this.repo.updateOrganization(orgId, {
      status: OrganizationStatus.ACTIVE,
      status_reason: input.reason,
      status_changed_at: new Date(),
      status_changed_by_id: actorUserId,
      deletion_scheduled_at: null,
    });
    this.record(actorUserId, {
      organization_id: orgId,
      action: AuditAction.RESTORE,
      entity_id: orgId,
      old_value: { status: OrganizationStatus.ARCHIVED },
      new_value: { status: OrganizationStatus.ACTIVE, reason: input.reason },
    });
    return OK;
  }

  // ── Audit ─────────────────────────────────────────────────────────────────

  /**
   * Record a staff action through the ONE recorder, so a console change carries the same
   * device, network and request context as anything the org's own staff did.
   *
   * `_actorUserId` is unused: `recordAudit` resolves the actor from the request (no
   * `authContext` + `req.auth` ⇒ STAFF), which also gets the session id right. Kept so
   * callers still read as "who did this". Never throws — buffering cannot fail the action.
   */
  private record(
    _actorUserId: bigint,
    input: {
      organization_id: bigint | null;
      action: AuditAction;
      entity_id: bigint | null;
      old_value?: Record<string, unknown> | null;
      new_value?: Record<string, unknown> | null;
      /** Dotted i18n path the org's Activity page renders instead of the generic per-action sentence. */
      summary_key?: string;
      summary_params?: Record<string, unknown>;
      entity_label?: string | null;
    },
  ): void {
    recordAudit({
      organizationId: input.organization_id,
      action: input.action,
      entityLabel: input.entity_label ?? null,
      summaryKey: input.summary_key,
      summaryParams: input.summary_params,
      // Staff acting inside someone else's org is always worth surfacing to that owner,
      // whatever the action — so NOTICE overrides the per-action default.
      severity: AuditSeverity.NOTICE,
      entityType: 'organization',
      // `AuditLog.entity_id` is a polymorphic `String?` key (no FK, heterogeneous
      // entity types), so the org id is rendered rather than stored as a BigInt.
      entityId: input.entity_id,
      before: input.old_value ?? null,
      after: input.new_value ?? null,
    });
  }
}

export const organizationsService = new OrganizationsService();
