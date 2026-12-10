import type { MemberStatus, Prisma, UserStatus } from '@/generated/prisma/client';
import { BaseRepository } from '@/infra/prisma';
// The Excel-import name-index primitives. `_shared` is the sanctioned cross-feature escape hatch
// (see its own docblock); `usage` and `customers` reach into it the same way.
import { buildNameIndex } from '@/common/excel/name-index';
import type { ExistingMemberInfo } from '@/modules/users/users.import';
import type { MEMBER_ATTENTION } from '@/modules/users/users.schema';

type MemberAttention = (typeof MEMBER_ATTENTION)[number];

/**
 * Internal rollback signal for `activateInvitedUser`'s CAS — thrown to abort the
 * transaction on a losing race, caught inside the same method, and never seen outside
 * this file. Not a `common/errors` type: it never reaches a controller.
 */
class AcceptInviteRaceError extends Error {}

/**
 * Exactly the User columns the two projections built from this include actually read —
 * `users.service.toUserView` and `platform-admin/members.service.toMember`.
 *
 * It was `user: true`, which selects EVERY column: a members page (up to 200 rows) read
 * `password_hash`, `mfa_secret`, `password_reset_token_hash` and `pending_email_token_hash`
 * out of the database on every request. Nothing ever reached the wire — both mappers
 * discard them — but there is no reason to read credentials to render a name and an email.
 */
const userSummarySelect = {
  id: true,
  email: true,
  username: true,
  name: true,
  phone: true,
  avatar_url: true,
  status: true,
  email_verified_at: true,
  last_login_at: true,
  mfa_enabled: true,
  must_change_password: true,
  created_at: true,
} satisfies Prisma.UserSelect;

/** The user-level projection (`toUserView`). Plain `User` rows satisfy it too. */
export type UserSummary = Prisma.UserGetPayload<{ select: typeof userSummarySelect }>;

/**
 * `userSummarySelect` + the two facts the managed-account rule needs about a MEMBER
 * (`users/credentials-guard.ts`): are they platform staff, and how many organizations do they
 * belong to right now. Only on the membership include, NOT in `userSummarySelect` — that one is
 * also satisfied by the plain `User` rows `update` / `activate` / `deactivate` return, which
 * carry no `_count`.
 *
 * The count is filtered to LIVE memberships: a person removed from their old shop is no longer
 * "someone else's staff member too".
 */
const memberUserSelect = {
  ...userSummarySelect,
  is_platform_staff: true,
  _count: { select: { organization_members: { where: { deleted_at: null } } } },
} satisfies Prisma.UserSelect;

/**
 * The membership shape every `withDetails` read returns. Exported so the two services
 * that map these rows describe the include once here instead of re-declaring it — the
 * re-declarations were what let the shape drift from what is actually selected.
 */
export type MemberWithDetails = Prisma.OrganizationMemberGetPayload<{
  include: typeof withDetails;
}>;

const withDetails = {
  user: { select: memberUserSelect },
  role: true,
  // Name only — the invite email has to say which workspace it is for, and re-fetching
  // the org per invite would be a second round-trip on an already-loaded relation.
  organization: { select: { name: true } },
  // Ditto for the inviter. Read from the PERSISTED `invited_by_id` rather than threaded
  // through as an argument, so a resend — which has no actor parameter — still names the
  // person who originally invited them instead of falling back to "You have been invited".
  invited_by: { select: { name: true } },
  branch: { select: { id: true, name: true } },
} satisfies Prisma.OrganizationMemberInclude;

/**
 * Build the Prisma `where` for a member listing from the optional filters. Pure and
 * exported so the filter matrix (q / status / role_id) can be unit-tested
 * without a database.
 *
 * The status filter matches the *derived* status computed in `users.service.toView`,
 * so the list, the tabs, and the inline status control all agree:
 *   - PENDING                → no accepted_at (invite outstanding)
 *   - ACTIVE                 → accepted, platform User.status ACTIVE AND member.status ACTIVE
 *   - INACTIVE / SUSPENDED X → accepted, and User.status = X (global lock wins) OR
 *                              (User.status ACTIVE AND member.status = X, the org-scoped case)
 */
export function buildMemberListWhere(
  organizationId: bigint,
  opts: { q?: string; status?: string; role_id?: bigint; branch_id?: bigint; attention?: MemberAttention },
  notDeleted: { deleted_at: null },
  now: Date = new Date(),
): Prisma.OrganizationMemberWhereInput {
  const and: Prisma.OrganizationMemberWhereInput[] = [];

  if (opts.attention === 'mfa_off') {
    and.push({ accepted_at: { not: null }, status: 'ACTIVE', user: { status: 'ACTIVE', mfa_enabled: false } });
  } else if (opts.attention === 'invite_expired') {
    and.push({ accepted_at: null, invitation_expires_at: { lt: now } });
  }

  if (opts.q) {
    and.push({
      user: {
        OR: [
          { name: { contains: opts.q, mode: 'insensitive' } },
          { email: { contains: opts.q, mode: 'insensitive' } },
          { username: { contains: opts.q, mode: 'insensitive' } },
        ],
      },
    });
  }

  if (opts.status === 'PENDING') {
    and.push({ accepted_at: null });
  } else if (opts.status) {
    and.push({ accepted_at: { not: null } });
    if (opts.status === 'ACTIVE') {
      and.push({ user: { status: 'ACTIVE' }, status: 'ACTIVE' });
    } else {
      const us = opts.status as UserStatus;
      const ms = opts.status as MemberStatus;
      and.push({
        OR: [{ user: { status: us } }, { AND: [{ user: { status: 'ACTIVE' } }, { status: ms }] }],
      });
    }
  }

  return {
    organization_id: organizationId,
    ...notDeleted,
    ...(opts.role_id ? { role_id: opts.role_id } : {}),
    ...(opts.branch_id ? { branch_id: opts.branch_id } : {}),
    ...(and.length ? { AND: and } : {}),
  };
}

/**
 * The `where` for ONE seat against the plan's `max_users` quota. Deliberately NOT
 * `buildMemberListWhere(orgId, { status: 'ACTIVE' }, …)`: that adds `accepted_at: { not: null }`
 * for any status filter, which would stop a pending invite from holding a seat — an org could
 * then issue unlimited invites and only pay once they were accepted.
 *
 * A seat is held while the membership is live AND not switched off at either level:
 *   - deleted (trashed membership)         → frees the seat
 *   - member.status INACTIVE/SUSPENDED     → frees the seat (org-scoped switch-off)
 *   - user.status  INACTIVE/SUSPENDED      → frees the seat (platform-wide lock)
 *   - invited, not yet accepted            → HOLDS the seat (ACTIVE/ACTIVE, accepted_at null)
 *
 * Exported so the staff console reports the same number the quota enforces — the two used to
 * disagree, the console counting accepted members and the quota counting everything live.
 */
export function billableSeatsWhere(
  organizationId: bigint,
  notDeleted: { deleted_at: null },
): Prisma.OrganizationMemberWhereInput {
  return {
    organization_id: organizationId,
    ...notDeleted,
    status: 'ACTIVE',
    user: { status: 'ACTIVE' },
  };
}


export class UsersRepository extends BaseRepository {
  listMembers(
    organizationId: bigint,
    opts: {
      limit: number;
      offset: number;
      q?: string;
      status?: string;
      role_id?: bigint;
      branch_id?: bigint;
      attention?: MemberAttention;
    },
  ) {
    const where = buildMemberListWhere(organizationId, opts, this.notDeleted);
    return Promise.all([
      this.db.organizationMember.findMany({
        where,
        include: withDetails,
        orderBy: [{ is_owner: 'desc' }, { invited_at: 'desc' }],
        take: opts.limit,
        skip: opts.offset,
      }),
      this.db.organizationMember.count({ where }),
    ]);
  }

  /** Count members matching a derived-status / role filter (powers /users/stats). */
  countMembers(
    organizationId: bigint,
    opts: { status?: string; role_id?: bigint; attention?: MemberAttention } = {},
  ) {
    return this.db.organizationMember.count({
      where: buildMemberListWhere(organizationId, opts, this.notDeleted),
    });
  }

  /**
   * Seats consumed against `max_users`. Separate from `countMembers` on purpose: that one
   * with no opts is `/users/stats`' `total` and must keep counting every live membership.
   */
  countBillableSeats(organizationId: bigint) {
    return this.db.organizationMember.count({
      where: billableSeatsWhere(organizationId, this.notDeleted),
    });
  }

  /** Count accepted members whose linked user has MFA enabled. */
  countMfaEnabled(organizationId: bigint) {
    return this.db.organizationMember.count({
      where: {
        organization_id: organizationId,
        ...this.notDeleted,
        accepted_at: { not: null },
        user: { mfa_enabled: true },
      },
    });
  }

  findMember(organizationId: bigint, memberId: bigint) {
    return this.db.organizationMember.findFirst({
      where: { id: memberId, organization_id: organizationId, ...this.notDeleted },
      include: withDetails,
    });
  }

  /** Resolve a membership by the USER id within an org — how the SPA keys members. */
  findMemberByUserId(organizationId: bigint, userId: bigint) {
    return this.db.organizationMember.findFirst({
      where: { organization_id: organizationId, user_id: userId, ...this.notDeleted },
      include: withDetails,
    });
  }

  /** Lean read for `users.barcode-guard.ts` — avoids `withDetails`' joins on every write. */
  findBarcodeOnlyByUserId(organizationId: bigint, userId: bigint) {
    return this.db.organizationMember.findFirst({
      where: { organization_id: organizationId, user_id: userId, ...this.notDeleted },
      select: { barcode: true },
    });
  }

  /**
   * Is this barcode spoken for by ANY member row in the org — live or trashed?
   *
   * Deliberately NOT filtered on `deleted_at`, matching every other `barcodeExists` in this
   * codebase: the unique on `organization_member` is not partial, so a soft-deleted member
   * still owns their code. Used only by `generateUniqueBarcode` to reject a candidate before
   * it is written, never to answer a user-facing "is this taken".
   */
  barcodeExists(organizationId: bigint, barcode: string): Promise<boolean> {
    return this.db.organizationMember
      .findFirst({ where: { organization_id: organizationId, barcode }, select: { id: true } })
      .then((row) => row !== null);
  }

  /** The TRASHED member holding a barcode, if any — feeds `resolveTrashedConflict`. */
  findTrashedByBarcode(organizationId: bigint, barcode: string) {
    return this.db.organizationMember
      .findFirst({
        where: { organization_id: organizationId, barcode, deleted_at: { not: null } },
        include: { user: { select: { name: true } } },
      })
      .then((row) => (row ? { id: row.id, name: row.user?.name ?? null } : null));
  }

  /** Badge card fields only — what `GET /:id/badge` and the label/QR renderer need. */
  findBadgeByUserId(organizationId: bigint, userId: bigint) {
    return this.db.organizationMember.findFirst({
      where: { organization_id: organizationId, user_id: userId, ...this.notDeleted },
      select: {
        id: true,
        barcode: true,
        badge_token: true,
        badge_expiry_mode: true,
        badge_expires_at: true,
        badge_generated_at: true,
      },
    });
  }

  /** Write the badge fields for a member, identified by USER id within the org. */
  async writeBadge(
    organizationId: bigint,
    userId: bigint,
    data: {
      barcode?: string;
      badge_token: string;
      badge_expiry_mode: string;
      badge_expires_at: Date | null;
      badge_generated_at: Date;
    },
  ) {
    const member = await this.db.organizationMember.findFirst({
      where: { organization_id: organizationId, user_id: userId, ...this.notDeleted },
      select: { id: true },
    });
    if (!member) return null;
    return this.db.organizationMember.update({ where: { id: member.id }, data });
  }

  /**
   * Resolve a scanned code to its member — tries `barcode` first, then `badge_token`, so one
   * scan surface covers a printed EAN-13 label AND a QR badge without the caller needing to
   * know which symbology produced the string. Scoped to the org AND excludes soft-deleted
   * members — a trashed member's badge must not resolve, even though the unique constraint
   * (not partial on `deleted_at`) still reserves their code.
   */
  findByBarcodeOrBadgeToken(organizationId: bigint, code: string) {
    return this.db.organizationMember.findFirst({
      where: {
        organization_id: organizationId,
        ...this.notDeleted,
        OR: [{ barcode: code }, { badge_token: code }],
      },
      include: {
        user: { select: { id: true, name: true, avatar_url: true, deleted_at: true } },
      },
    });
  }

  /** The TRASHED member a scanned code belongs to, if any — distinguishes NOT_FOUND from TRASHED. */
  findTrashedByBarcodeOrBadgeToken(organizationId: bigint, code: string) {
    return this.db.organizationMember.findFirst({
      where: {
        organization_id: organizationId,
        deleted_at: { not: null },
        OR: [{ barcode: code }, { badge_token: code }],
      },
      select: { id: true },
    });
  }

  findUserById(userId: bigint) {
    return this.db.user.findUnique({ where: { id: userId } });
  }

  findMembershipByUser(organizationId: bigint, userId: bigint) {
    return this.db.organizationMember.findFirst({
      where: { organization_id: organizationId, user_id: userId, ...this.notDeleted },
    });
  }

  findByInviteTokenHash(hash: string) {
    return this.db.organizationMember.findFirst({
      where: { invitation_token_hash: hash, accepted_at: null, ...this.notDeleted },
      include: { user: true },
    });
  }

  findUserByEmail(email: string) {
    return this.db.user.findUnique({ where: { email } });
  }

  findUserByUsername(username: string) {
    return this.db.user.findUnique({ where: { username } });
  }

  /** The org's slug — the `.dokchampa` in a suggested `noy.dokchampa`. */
  async findOrgSlug(organizationId: bigint): Promise<string | null> {
    const org = await this.db.organization.findUnique({
      where: { id: organizationId },
      select: { slug: true },
    });
    return org?.slug ?? null;
  }

  /** Which of these usernames some account already holds (deleted accounts included — the unique does). */
  async findTakenUsernames(usernames: string[]): Promise<Set<string>> {
    if (!usernames.length) return new Set();
    const rows = await this.db.user.findMany({
      where: { username: { in: usernames } },
      select: { username: true },
    });
    return new Set(rows.map((r) => r.username).filter((u): u is string => u !== null));
  }

  /** A new account with no password yet — it signs in once its setup link is redeemed. */
  createInvitedUser(data: { email: string | null; username: string | null; name?: string | null }) {
    return this.db.user.create({
      data: { email: data.email, username: data.username, name: data.name ?? null, status: 'ACTIVE' },
    });
  }

  // Tenant-isolation check — a member's role must belong to the caller's org.
  /** Validates the role a member may be assigned — a trashed role is not one. */
  findRoleForOrg(organizationId: bigint, roleId: bigint) {
    return this.db.role.findFirst({
      where: {
        id: roleId,
        ...this.notDeleted,
        OR: [{ organization_id: organizationId }, { organization_id: null, is_system: true }],
      },
    });
  }


  // ── Excel-import name indexes (see users.import.service) ──

  /**
   * Assignable role name (lowercased) → id. Deliberately the SAME `where` as `findRoleForOrg`,
   * so a name the import resolves is a role `validateAssignment` will then accept.
   *
   * ⚠ Order is load-bearing. `@@unique([organization_id, name])` makes names unique per
   * organization_id VALUE — and a global system role has `organization_id = null` — so an org's
   * own "Manager" and the system "Manager" are both legal and both assignable. `buildNameIndex`
   * is first-match-wins, so org-owned rows are fed FIRST: the org named it, the org meant it.
   *
   * Sorted in code rather than by `orderBy`: under a plain Postgres `DESC` NULLs sort FIRST, which
   * would silently hand every ambiguous name to the system role instead.
   *
   * `is_active` is NOT filtered, matching `findRoleForOrg`. The schema calls an inactive role
   * "unassignable" but neither this nor the single-invite path enforces that today; diverging here
   * would make the import reject a role the invite form accepts.
   */
  async roleNameIndex(organizationId: bigint): Promise<Map<string, bigint>> {
    const rows = await this.db.role.findMany({
      where: {
        ...this.notDeleted,
        OR: [{ organization_id: organizationId }, { organization_id: null, is_system: true }],
      },
      select: { id: true, name: true, organization_id: true },
      orderBy: { id: 'asc' },
    });
    const ordered = [
      ...rows.filter((r) => r.organization_id !== null),
      ...rows.filter((r) => r.organization_id === null),
    ];
    return buildNameIndex(
      ordered,
      (r) => r.name,
      (r) => r.id,
    );
  }

  /**
   * Every membership this org has ever held for an email — **including trashed ones**.
   *
   * `@@unique([user_id, organization_id])` is not partial on `deleted_at`, so a soft-deleted
   * membership still owns the pair, while `findMembershipByUser` filters it out. That is why
   * re-inviting a removed member sails past `invite()`'s ConflictError and then dies on a raw
   * P2002. The import has to see the trashed row to reject it with something an operator can act
   * on ("restore them from Trash") instead of a 500. Same reasoning as
   * `roleRepository.findAnyIncludingDeleted`.
   *
   * Live memberships are fed first so a live row always beats a trashed one for the same email —
   * a person removed and later re-invited has both.
   *
   * Carries the stored membership (role, staff fields, barcode): the import UPDATES a
   * live member, and `updateProfile` is a full PUT, so every cell the sheet leaves blank is
   * filled from here rather than cleared.
   */
  async memberEmailIndex(organizationId: bigint): Promise<Map<string, ExistingMemberInfo>> {
    const rows = await this.db.organizationMember.findMany({
      // NO `notDeleted` — see the docblock; the trashed rows are the point.
      where: { organization_id: organizationId },
      select: {
        id: true,
        user_id: true,
        deleted_at: true,
        role_id: true,
        is_owner: true,
        staff_id: true,
        staff_title: true,
        staff_note: true,
        barcode: true,
        user: { select: { email: true, name: true } },
      },
      orderBy: { id: 'asc' },
    });
    const ordered = [
      ...rows.filter((r) => r.deleted_at === null),
      ...rows.filter((r) => r.deleted_at !== null),
    ];
    return buildNameIndex(
      ordered,
      (r) => r.user?.email,
      (r) => ({
        member_id: r.id,
        user_id: r.user_id,
        deleted_at: r.deleted_at,
        name: r.user?.name ?? null,
        role_id: r.role_id,
        is_owner: r.is_owner,
        staff_id: r.staff_id,
        staff_title: r.staff_title,
        staff_note: r.staff_note,
        barcode: r.barcode,
      }),
    );
  }

  createMembership(data: {
    organization_id: bigint;
    user_id: bigint;
    role_id: bigint;
    staff_id: string | null;
    staff_title: string | null;
    staff_note: string | null;
    unit?: string | null;
    branch_id?: bigint | null;
    barcode: string;
    invited_by_id: bigint;
    /** Null together with `invitation_expires_at` for a member created WITH a password. */
    invitation_token_hash: string | null;
    invitation_expires_at: Date | null;
    /** Set for a member created with a password: they are in from the start, no invite to accept. */
    accepted_at?: Date | null;
  }) {
    return this.db.$transaction(async (tx) => {
      const member = await tx.organizationMember.create({
        data: {
          organization_id: data.organization_id,
          user_id: data.user_id,
          role_id: data.role_id,
          staff_id: data.staff_id,
          staff_title: data.staff_title,
          staff_note: data.staff_note,
          unit: data.unit ?? null,
          branch_id: data.branch_id ?? null,
          barcode: data.barcode,
          invited_by_id: data.invited_by_id,
          invitation_token_hash: data.invitation_token_hash,
          invitation_expires_at: data.invitation_expires_at,
          accepted_at: data.accepted_at ?? null,
        },
      });
      return tx.organizationMember.findUniqueOrThrow({
        where: { id: member.id },
        include: withDetails,
      });
    });
  }

  updateMembership(
    memberId: bigint,
    data: { scalars: Prisma.OrganizationMemberUncheckedUpdateInput },
  ) {
    return this.db.$transaction(async (tx) => {
      if (Object.keys(data.scalars).length) {
        await tx.organizationMember.update({ where: { id: memberId }, data: data.scalars });
      }
      return tx.organizationMember.findUniqueOrThrow({
        where: { id: memberId },
        include: withDetails,
      });
    });
  }

  regenerateInvite(memberId: bigint, hash: string, expiresAt: Date) {
    return this.db.organizationMember.update({
      where: { id: memberId },
      data: { invitation_token_hash: hash, invitation_expires_at: expiresAt },
      include: withDetails,
    });
  }

  /**
   * Accept an invite for an account that has no credentials yet: set the password +
   * mark the membership accepted (atomic), but ONLY if `hash` still matches the live
   * grant — a compare-and-swap, the sibling of `AuthRepository.consumePasswordReset`.
   * Burning the token and checking it are the same `updateMany`, so two concurrent
   * redemptions of one link can't both win: the loser's `count` comes back 0 and
   * `AcceptInviteRaceError` unwinds the transaction before any password is written.
   *
   * The membership CAS runs BEFORE the user write and rolls it back on a loss —
   * writing the password first would let a losing racer's password persist even
   * though `accepted_at` was never actually claimed by that request.
   *
   * ONLY valid when `password_hash` is null — the invite token is the proof of identity
   * for a brand-new account, and nothing else. For an account that already has a
   * password, use `acceptMembership` instead; writing a password here would turn any
   * invite into a credential reset. See `authService.acceptInvite`.
   */
  async activateInvitedUser(
    memberId: bigint,
    userId: bigint,
    passwordHash: string,
    hash: string,
    name?: string,
  ): Promise<{ count: number }> {
    try {
      return await this.db.$transaction(async (tx) => {
        const membership = await tx.organizationMember.updateMany({
          where: { id: memberId, invitation_token_hash: hash, accepted_at: null },
          data: { accepted_at: new Date(), invitation_token_hash: null, invitation_expires_at: null },
        });
        if (membership.count === 0) throw new AcceptInviteRaceError();
        await tx.user.update({
          where: { id: userId },
          data: {
            password_hash: passwordHash,
            status: 'ACTIVE',
            // The person chose this password themselves — nothing an admin set survives.
            must_change_password: false,
            ...(name ? { name } : {}),
          },
        });
        // Redeeming an emailed link proves the inbox, so it verifies the address — but only
        // when there IS one. A username-only account's setup link was pasted into a chat,
        // which proves nothing about any email, and it has none to stamp anyway.
        await tx.user.updateMany({
          where: { id: userId, email: { not: null } },
          data: { email_verified_at: new Date() },
        });
        return membership;
      });
    } catch (err) {
      if (err instanceof AcceptInviteRaceError) return { count: 0 };
      throw err;
    }
  }

  /**
   * Accept an invite for an EXISTING account joining an additional organization. Marks
   * the membership accepted and burns the token — the user row is deliberately left
   * untouched (`@@unique([user_id, organization_id])` means one person legitimately
   * belongs to many orgs; the invite grants membership, never credentials).
   *
   * Compare-and-swap on `hash`, mirroring `activateInvitedUser` — see there for why.
   */
  acceptMembership(memberId: bigint, hash: string) {
    return this.db.organizationMember.updateMany({
      where: { id: memberId, invitation_token_hash: hash, accepted_at: null },
      data: { accepted_at: new Date(), invitation_token_hash: null, invitation_expires_at: null },
    });
  }

  /** Patch user-level scalar fields (name / phone / avatar_url). */
  updateUser(userId: bigint, data: Prisma.UserUncheckedUpdateInput) {
    return this.db.user.update({ where: { id: userId }, data });
  }

  setUserStatus(userId: bigint, status: UserStatus) {
    return this.db.user.update({ where: { id: userId }, data: { status } });
  }

  /**
   * An admin sets someone's password (`POST /users/:id/set-password`). Also burns any live
   * reset grant — a link issued before the admin stepped in must not outlive the new password —
   * and, by default, flags the account so the person replaces it at their next sign-in: the
   * admin knows this password, so it should not stay theirs.
   */
  setPasswordByAdmin(userId: bigint, passwordHash: string, mustChangePassword: boolean) {
    return this.db.user.update({
      where: { id: userId },
      data: {
        password_hash: passwordHash,
        must_change_password: mustChangePassword,
        password_reset_token_hash: null,
        password_reset_expires_at: null,
      },
    });
  }

  /**
   * Admin-issued password reset grant. Same single column pair the self-service flow
   * writes, so whichever link was issued last is the only one that still works.
   */
  setPasswordResetGrant(userId: bigint, hash: string, expiresAt: Date) {
    return this.db.user.update({
      where: { id: userId },
      data: { password_reset_token_hash: hash, password_reset_expires_at: expiresAt },
    });
  }

  /**
   * Admin-initiated MFA reset: clear the sealed secret + verification timestamps and burn
   * every recovery code, so the member re-enrolls from scratch. Mirrors the self-service
   * disable in `me/mfa.service`, minus the password re-proof (an admin is acting here).
   */
  clearMfa(userId: bigint) {
    return this.db.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: userId },
        data: {
          mfa_enabled: false,
          mfa_secret: null,
          mfa_verified_at: null,
          mfa_last_used_at: null,
        },
      });
      await tx.mfaRecoveryCode.deleteMany({ where: { user_id: userId } });
    });
  }

  softDeleteMembership(id: bigint) {
    return this.db.organizationMember.update({ where: { id }, data: this.softDeletePatch() });
  }

  // ── Staff-console additions (org-scoped member status; flexible member create) ──

  /**
   * Set the ORG-scoped member status (+ reason). Distinct from `setUserStatus`, which is
   * platform-wide: this locks a person out of ONE org without touching their access to
   * others — the fix for the cross-tenant reach of the old global deactivate.
   */
  setMemberStatus(memberId: bigint, status: MemberStatus, reason: string | null) {
    return this.db.organizationMember.update({
      where: { id: memberId },
      data: { status, status_reason: reason },
      include: withDetails,
    });
  }

  /**
   * Create a user that already has a password — the admin-set credential path (portal Add staff
   * "Set a password now", console Add member / org owner). `mustChangePassword` makes them pick
   * their own at first sign-in.
   */
  createUserWithPassword(data: {
    email: string | null;
    username: string | null;
    name: string | null;
    passwordHash: string;
    mustChangePassword: boolean;
  }) {
    return this.db.user.create({
      data: {
        email: data.email,
        username: data.username,
        name: data.name,
        password_hash: data.passwordHash,
        must_change_password: data.mustChangePassword,
        status: 'ACTIVE',
      },
    });
  }

  /**
   * Membership create with caller-controlled acceptance — generalises `createMembership`
   * for the staff console, which needs BOTH shapes: a pending invite (token set,
   * `accepted_at` null) and an immediately-active member (temp password already set,
   * `accepted_at` now, no token).
   */
  createStaffMembership(data: {
    organization_id: bigint;
    user_id: bigint;
    role_id: bigint;
    staff_title: string | null;
    invited_by_id: bigint;
    invitation_token_hash: string | null;
    invitation_expires_at: Date | null;
    accepted_at: Date | null;
  }) {
    return this.db.$transaction(async (tx) => {
      const member = await tx.organizationMember.create({
        data: {
          organization_id: data.organization_id,
          user_id: data.user_id,
          role_id: data.role_id,
          staff_title: data.staff_title,
          invited_by_id: data.invited_by_id,
          invitation_token_hash: data.invitation_token_hash,
          invitation_expires_at: data.invitation_expires_at,
          accepted_at: data.accepted_at,
        },
      });
      return tx.organizationMember.findUniqueOrThrow({
        where: { id: member.id },
        include: withDetails,
      });
    });
  }
}

export const usersRepository = new UsersRepository();
