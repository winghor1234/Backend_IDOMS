import { isReservedOrgSlug } from '@/common/utils/reserved-slugs';
import { slugify } from '@/common/utils/slug';
import type { Organization, Prisma } from '@/generated/prisma/client';
import { BaseRepository } from '@/infra/prisma';

interface CreateOrgInput {
  name: string;
  slug?: string;
  currency_code?: string;
  locale?: string;
  timezone?: string;
  vat_rate_bps?: number;
  prices_include_vat?: boolean;
  vat_id?: string;
}

/**
 * The columns an ORG OWNER may write on their own org row.
 *
 * Typed as an explicit patch rather than `Prisma.OrganizationUncheckedUpdateInput` on
 * purpose: `currency_code`, `slug`, `status` and `support_tier` are then unwritable
 * through this path at COMPILE time, not merely unlisted in a zod schema someone can
 * widen later.
 */
export interface OrganizationProfilePatch {
  name?: string;
  business_legal_name?: string | null;
  brand_color?: string | null;
  timezone?: string;
  locale?: string;
  vat_rate_bps?: number;
  prices_include_vat?: boolean;
  vat_id?: string | null;
  billing_email?: string | null;
}

/**
 * Re-exported so the many existing importers of `@/modules/organizations/organization.repository`
 * keep working. The implementation lives in `common/utils/slug`.
 */
export { slugify } from '@/common/utils/slug';

/**
 * First unused slug in the sequence `base`, `base-2`, `base-3`, … (within the tx).
 *
 * A RESERVED slug is treated exactly like a taken one, so the loop walks past it instead of
 * failing the create — see `isReservedOrgSlug`.
 */
async function nextAvailableSlug(tx: Prisma.TransactionClient, base: string): Promise<string> {
  let slug = base;
  for (
    let n = 2;
    isReservedOrgSlug(slug) || (await tx.organization.findUnique({ where: { slug } }));
    n += 1
  ) {
    slug = `${base}-${n}`;
  }
  return slug;
}

/**
 * The shared spine of every org creation: slug → org → owner membership. Extracted so the self-serve and staff-initiated paths
 * can't drift on the parts that must stay identical (owner is always `role_owner`,
 * is_owner, on the seeded global role). What differs — who the owner is and whether their
 * session gets repointed — stays with the caller.
 *
 * `acceptedAt` null + a token = a pending invite; a date = an already-active owner.
 */
async function insertOrgSkeleton(
  tx: Prisma.TransactionClient,
  params: {
    input: CreateOrgInput;
    ownerUserId: bigint;
    acceptedAt: Date | null;
    invitedById?: bigint | null;
    invitationTokenHash?: string | null;
    invitationExpiresAt?: Date | null;
  },
): Promise<{ org: Organization; memberId: bigint }> {
  const slug = await nextAvailableSlug(tx, slugify(params.input.slug ?? params.input.name));
  const org = await tx.organization.create({
    data: {
      name: params.input.name,
      slug,
      currency_code: params.input.currency_code ?? 'USD',
      locale: params.input.locale ?? 'en-US',
      timezone: params.input.timezone ?? 'UTC',
      vat_rate_bps: params.input.vat_rate_bps,
      prices_include_vat: params.input.prices_include_vat,
      vat_id: params.input.vat_id,
    },
  });


  // `role_owner` is the catalog SLUG, never the primary key — `Role.id` is assigned by
  // `autoincrement()`, so the global system row has to be looked up by its natural key
  // (global = `organization_id: null`). Writing the slug into `role_id` used to work only
  // because ids were strings and the seed chose them.
  const ownerRole = await tx.role.findFirst({
    where: { organization_id: null, is_system: true, name: 'Owner' },
    select: { id: true },
  });

  const member = await tx.organizationMember.create({
    data: {
      organization_id: org.id,
      user_id: params.ownerUserId,
      role_id: ownerRole?.id ?? null,
      is_owner: true,
      accepted_at: params.acceptedAt,
      invited_by_id: params.invitedById ?? null,
      invitation_token_hash: params.invitationTokenHash ?? null,
      invitation_expires_at: params.invitationExpiresAt ?? null,
    },
  });

  return { org, memberId: member.id };
}

/** Data access for identity/tenancy resolution. Owns no HTTP concerns. */
export class OrganizationRepository extends BaseRepository {
  findUserWithMemberships(userId: bigint) {
    return this.db.user.findUnique({
      where: { id: userId },
      include: {
        organization_members: {
          // Also SECURITY: removing a member only soft-deletes this row. Without the filter
          // `loadContext` found the removed membership, saw `accepted_at` still set, and kept
          // serving the removed member's token — "Remove" revoked nothing.
          where: { deleted_at: null },
        },
      },
    });
  }

  findById(organizationId: bigint) {
    return this.db.organization.findUnique({ where: { id: organizationId } });
  }


  /**
   * SELF-SERVE onboarding: the caller creates their own org and becomes its Owner. The
   * caller already exists as an (org-less) user, so their existing sessions are repointed
   * at the new org — a token refresh then keeps them in-org (the P0 "onboarding org-drop"
   * fix). This session repoint is exactly why the staff path below cannot reuse this
   * method: there the caller is a STAFFER, and attaching their session to the customer's
   * org would be a tenant leak.
   */
  createOrganizationWithOwner(userId: bigint, input: CreateOrgInput): Promise<Organization> {
    return this.db.$transaction(async (tx) => {
      const { org } = await insertOrgSkeleton(tx, {
        input,
        ownerUserId: userId,
        acceptedAt: new Date(),
      });
      await tx.session.updateMany({
        where: { user_id: userId, organization_id: null, revoked_at: null },
        data: { organization_id: org.id },
      });
      return org;
    });
  }

  /**
   * STAFF-initiated creation: a platform staffer stands up a customer org for someone
   * else. Atomic across org + owner user + membership + optional branch.
   *
   * Two things the self-serve path must NOT do, and this one must:
   *  - the owner is a DIFFERENT person (found by email or created here), never the caller
   *  - NO session repoint — the caller's (staff) session has nothing to do with this org
   *
   * The owner credential is resolved by the caller and passed in as either a hashed temp
   * password (→ membership active immediately) or an invite-token hash (→ pending, owner
   * sets their own password on accept). Exactly one is set; the service guarantees that.
   *
   * The owner is identified by email and/or username. Only an EMAIL can match an existing
   * account (`users/account-provisioning.ts` — never join by username); a username-only owner
   * is always a new account.
   */
  createOrgForStaff(params: {
    input: CreateOrgInput;
    actorUserId: bigint;
    owner: {
      email: string | null;
      username: string | null;
      name: string | null;
      passwordHash: string | null;
      /** Only meaningful with `passwordHash`: replace the staff-set password at first sign-in. */
      mustChangePassword: boolean;
      invitationTokenHash: string | null;
      invitationExpiresAt: Date | null;
    };
  }): Promise<{
    org: Organization;
    ownerUserId: bigint;
    ownerExisting: boolean;
    memberId: bigint;
  }> {
    return this.db.$transaction(async (tx) => {
      const email = params.owner.email?.trim().toLowerCase() || null;
      const existing = email ? await tx.user.findUnique({ where: { email } }) : null;
      const ownerExisting = existing !== null;
      const ownerUser =
        existing ??
        (await tx.user.create({
          data: {
            email,
            username: params.owner.username,
            name: params.owner.name,
            password_hash: params.owner.passwordHash,
            must_change_password:
              params.owner.passwordHash !== null && params.owner.mustChangePassword,
            status: 'ACTIVE',
          },
        }));

      // Invite path leaves the membership pending; temp-password / existing-account path
      // is active from the start.
      const acceptedAt = params.owner.invitationTokenHash ? null : new Date();
      const { org, memberId } = await insertOrgSkeleton(tx, {
        input: params.input,
        ownerUserId: ownerUser.id,
        acceptedAt,
        invitedById: params.actorUserId,
        invitationTokenHash: params.owner.invitationTokenHash,
        invitationExpiresAt: params.owner.invitationExpiresAt,
      });

      return { org, ownerUserId: ownerUser.id, ownerExisting, memberId };
    });
  }

  /**
   * Move the org's logo pointer (a storage KEY, or null to clear it). Kept separate from
   * `updateProfile` because the logo is a storage key with its own delete lifecycle, not
   * a value: the service has to reach the previous key to clean it up.
   */
  updateLogo(organizationId: bigint, logoUrl: string | null): Promise<Organization> {
    return this.db.organization.update({
      where: { id: organizationId },
      data: { logo_url: logoUrl },
    });
  }

  /**
   * Self-service profile edit (PATCH /organizations/me). Sparse by construction — the
   * service only sets keys the request actually carried, so an omitted column is left
   * untouched rather than nulled.
   */
  updateProfile(organizationId: bigint, data: OrganizationProfilePatch): Promise<Organization> {
    return this.db.organization.update({ where: { id: organizationId }, data });
  }

  /** Slug availability for the create wizard's live check (outside any tx). */
  findBySlug(slug: string) {
    return this.db.organization.findUnique({ where: { slug }, select: { id: true } });
  }
}

export const organizationRepository = new OrganizationRepository();
