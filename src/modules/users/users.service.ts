import { randomUUID } from 'node:crypto';
import type { Prisma } from '@/generated/prisma/client';
import { AuditAction, AuditSeverity } from '@/generated/prisma/client';
import { generateOpaqueToken } from '@/access/tokens';
import { AUDIT_ENTITY, recordAudit } from '@/common/audit';
import {
  BadRequestError,
  ConflictError,
  DuplicateBarcodeError,
  ForbiddenError,
  IdentityConflictError,
  NotFoundError,
  ServiceUnavailableError,
  ValidationError,
} from '@/common/errors';
import { paginate, type Paginated } from '@/common/utils/pagination';
import { hashPassword } from '@/common/utils/password';
import { userLabel } from '@/common/utils/user-label';
import { normalizeUsername } from '@/common/validation/username';
import { INVITE_TTL_MS } from '@/config/constants';
import { env } from '@/config/env';
import { buildInviteUrl } from '@/infra/notify/links/invite-link';
import { buildResetUrl } from '@/infra/notify/links/reset-link';
import {
  sendPasswordReset as sendPasswordResetMail,
  sendUserInvite,
} from '@/infra/notify/notify.email';
import { issueResetGrant } from '@/modules/auth/password-reset';
import { resolveAvatarUrl } from '@/infra/storage/avatar';
import { withTransaction } from '@/infra/prisma';
import type { TxScope } from '@/infra/prisma/transaction';
import { authService } from '@/modules/auth/auth.service';
import type { AcceptedInvite, RequestMeta } from '@/modules/auth/auth.types';
import { generateUniqueBarcode } from '@/common/barcode/barcode-generate';
import { isUniqueViolation, resolveTrashedConflict } from '@/common/errors/trashed-conflict';
import { roleService } from '@/modules/roles/role.service';
import { branchService } from '@/modules/branches/branch.service';
import { meService } from '@/modules/me/me.service';
import type { SessionListView } from '@/modules/me/me.types';
import { identityRaceError, planAccountProvisioning } from '@/modules/users/account-provisioning';
import {
  assertCanManageCredentials,
  type CredentialsActor,
  type CredentialsRefusal,
  type CredentialsTarget,
  credentialsRefusal,
  credentialsRefusalError,
} from '@/modules/users/credentials-guard';
import {
  checkUsernameAvailability,
  suggestFreeUsername,
  type UsernameAvailability,
} from '@/modules/users/username-availability';
import {
  type MemberWithDetails,
  UsersRepository,
  type UserSummary,
  usersRepository,
} from '@/modules/users/users.repository';
import type {
  AcceptInviteInput,
  AssignRoleInput,
  BadgeGenerateInput,
  InviteUserInput,
  ListUsersQuery,
  MemberProfileInput,
  SetPasswordInput,
  SetUserStatusInput,
  UpdateUserInput,
} from '@/modules/users/users.schema';
import type {
  BadgeResolveResult,
  BadgeView,
  InviteIssued,
  MemberView,
  PasswordResetIssued,
  UserStatsView,
  UserView,
} from '@/modules/users/users.types';


/** The permission that makes a member a user-manager — see the `peer_admin` refusal. */
const USER_MANAGE = 'platform.users.manage';

/**
 * `canManageCredentials` is decided by the caller (`UsersService.present`), which knows who
 * is asking; a view built without an actor (an internal caller such as the Excel import)
 * reports false rather than guessing.
 */
function toView(m: MemberWithDetails, canManageCredentials = false): MemberView {
  // Derived from three axes, most-blocking first (see MemberStatus doc):
  //   1. no accepted_at  → PENDING (invite outstanding)
  //   2. platform-wide User.status not ACTIVE → that (staff banned them everywhere)
  //   3. otherwise the org-scoped OrganizationMember.status
  // PENDING is never stored, so it can't contradict the columns.
  const status = !m.accepted_at
    ? 'PENDING'
    : m.user && m.user.status !== 'ACTIVE'
      ? m.user.status
      : m.status;
  return {
    id: m.user?.id ?? '',
    email: m.user?.email ?? null,
    username: m.user?.username ?? null,
    name: m.user?.name ?? null,
    phone: m.user?.phone ?? null,
    avatar_url: m.user?.avatar_url ?? null,
    status,
    last_login_at: m.user?.last_login_at?.toISOString() ?? null,
    mfa_enabled: m.user?.mfa_enabled ?? false,
    must_change_password: m.user?.must_change_password ?? false,
    can_manage_credentials: canManageCredentials,
    member_id: m.id,
    role: m.role ? { id: m.role.id, name: m.role.name, is_system: m.role.is_system } : null,
    role_id: m.role_id,
    is_owner: m.is_owner,
    created_at: m.created_at.toISOString(),
    updated_at: m.updated_at.toISOString(),
    invited_at: m.invited_at.toISOString(),
    invited_by_id: m.invited_by_id,
    invitation_expires_at: m.invitation_expires_at?.toISOString() ?? null,
    accepted_at: m.accepted_at?.toISOString() ?? null,
    role_expires_at: null,
    last_active_at: m.last_active_at?.toISOString() ?? null,
    staff_id: m.staff_id,
    staff_title: m.staff_title,
    staff_note: m.staff_note,
    unit: m.unit,
    branch: m.branch,
    status_reason: m.status_reason,
    barcode: m.barcode,
    has_badge: m.badge_token != null,
  };
}

/** User-level projection (PlatformUser). */
function toUserView(u: UserSummary): UserView {
  return {
    id: u.id,
    email: u.email,
    username: u.username,
    name: u.name,
    phone: u.phone,
    avatar_url: u.avatar_url,
    status: u.status,
    email_verified_at: u.email_verified_at?.toISOString() ?? null,
    last_login_at: u.last_login_at?.toISOString() ?? null,
    mfa_enabled: u.mfa_enabled,
    must_change_password: u.must_change_password,
    created_at: u.created_at.toISOString(),
  };
}

/** The managed-account facts about a loaded member (see `credentials-guard.ts`). */
function credentialsTarget(m: MemberWithDetails, holdsUserManage: boolean): CredentialsTarget {
  return {
    userId: m.user_id,
    isOwner: m.is_owner,
    accepted: m.accepted_at !== null,
    isPlatformStaff: m.user?.is_platform_staff ?? false,
    liveMemberships: m.user?._count.organization_members ?? 0,
    holdsUserManage,
  };
}

/**
 * Take someone out of an organization — the ONE way both remove paths do it (this service's
 * `remove` and the console's `membersService.removeMember`).
 *
 * Soft-deleting the membership used to be all either did, and it was not enough: sessions
 * already issued for that org kept working, because nothing looked at `deleted_at` on the way
 * in. `loadContext` now ignores trashed memberships; ending the sessions here is what signs the
 * person out on their very next request instead of at their token's expiry — and only in THIS
 * org, never the other shops they work at.
 */
export async function removeMembership(
  repo: UsersRepository,
  member: { id: bigint; user_id: bigint; organization_id: bigint },
): Promise<void> {
  await repo.softDeleteMembership(member.id);
  await authService.revokeSessionsInOrg(member.user_id, member.organization_id);
}

/**
 * `toView` / `toUserView` carry the raw stored avatar pointer; these re-sign it so an
 * internal storage key becomes a fresh, loadable URL (list views render the value as-is,
 * so an unresolved key or an expired presigned URL would show a broken image). `cache` is
 * the page-level cache from `list()` — see `resolveAvatarUrl`.
 */
async function withMemberAvatar(v: MemberView, cache?: Map<string, string>): Promise<MemberView> {
  v.avatar_url = await resolveAvatarUrl(v.avatar_url, cache);
  return v;
}
async function withUserAvatar(v: UserView, cache?: Map<string, string>): Promise<UserView> {
  v.avatar_url = await resolveAvatarUrl(v.avatar_url, cache);
  return v;
}

/**
 * Org-scoped member management. Every method is bound to the caller's current org.
 * Detail/mutation routes resolve members by the USER id (how the admin portal keys
 * them). The role is validated to belong to that org (tenant
 * isolation), and a member cannot change/remove their own or the owner's role.
 */
export class UsersService {
  constructor(
    private readonly repo: UsersRepository = usersRepository,
    // A closure, not `roleService.getPermissionCodes`: read at call time, so this module's
    // place in the auth ↔ users import cycle can't reach it half-initialized.
    private readonly permissionCodes: (roleId: bigint) => Promise<string[]> = (roleId) =>
      roleService.getPermissionCodes(roleId),
  ) {}

  /** Which of these roles grant `platform.users.manage` — one lookup per DISTINCT role. */
  private async rolesManagingUsers(roleIds: Array<bigint | null>): Promise<Set<bigint>> {
    const distinct = [...new Set(roleIds.filter((r): r is bigint => r !== null))];
    const codes = await Promise.all(distinct.map((id) => this.permissionCodes(id)));
    return new Set(distinct.filter((_, i) => codes[i]?.includes(USER_MANAGE) ?? false));
  }

  /** Why `actor` may not manage each member's sign-in details (null = they may). */
  private async refusals(
    members: MemberWithDetails[],
    actor: CredentialsActor,
    opts: { requireAccepted?: boolean } = {},
  ): Promise<Array<CredentialsRefusal | null>> {
    const managers = await this.rolesManagingUsers(members.map((m) => m.role_id));
    return members.map((m) =>
      credentialsRefusal(
        credentialsTarget(m, m.role_id !== null && managers.has(m.role_id)),
        actor,
        opts,
      ),
    );
  }

  private async assertManaged(
    member: MemberWithDetails,
    actor: CredentialsActor,
    opts: { requireAccepted?: boolean } = {},
  ): Promise<void> {
    const [reason] = await this.refusals([member], actor, opts);
    if (reason) throw credentialsRefusalError(reason);
  }

  /** Member views for `actor`, with `can_manage_credentials` filled in. */
  private async present(
    members: MemberWithDetails[],
    actor?: CredentialsActor,
    avatarCache?: Map<string, string>,
  ): Promise<MemberView[]> {
    const refusals = actor ? await this.refusals(members, actor) : members.map(() => 'self' as const);
    return Promise.all(
      members.map((m, i) => withMemberAvatar(toView(m, refusals[i] === null), avatarCache)),
    );
  }

  private async presentOne(member: MemberWithDetails, actor?: CredentialsActor): Promise<MemberView> {
    return (await this.present([member], actor))[0]!;
  }

  async list(
    organizationId: bigint,
    params: ListUsersQuery,
    actor?: CredentialsActor,
  ): Promise<Paginated<MemberView>> {
    const [items, total] = await this.repo.listMembers(organizationId, {
      limit: params.limit,
      offset: params.offset,
      q: params.search ?? params.q,
      status: params.status,
      role_id: params.role_id,
      branch_id: params.branch_id,
      attention: params.attention,
    });
    // One cache for the whole page — see resolveAvatarUrl.
    const views = await this.present(items, actor, new Map<string, string>());
    return paginate(views, total, params);
  }

  /** Aggregate member counts for the Users page stat cards + tab badges. */
  async stats(organizationId: bigint): Promise<UserStatsView> {
    const [total, active, inactive, suspended, pending, mfa_enabled, mfa_off, invite_expired] = await Promise.all([
      this.repo.countMembers(organizationId),
      this.repo.countMembers(organizationId, { status: 'ACTIVE' }),
      this.repo.countMembers(organizationId, { status: 'INACTIVE' }),
      this.repo.countMembers(organizationId, { status: 'SUSPENDED' }),
      this.repo.countMembers(organizationId, { status: 'PENDING' }),
      this.repo.countMfaEnabled(organizationId),
      this.repo.countMembers(organizationId, { attention: 'mfa_off' }),
      this.repo.countMembers(organizationId, { attention: 'invite_expired' }),
    ]);
    return { total, active, inactive, suspended, pending, mfa_enabled, mfa_off, invite_expired };
  }

  async get(organizationId: bigint, userId: bigint, actor?: CredentialsActor): Promise<MemberView> {
    const member = await this.repo.findMemberByUserId(organizationId, userId);
    if (!member) throw new NotFoundError('User not found');
    return this.presentOne(member, actor);
  }

  /** GET /users/username-available — the Add staff form's live check. */
  usernameAvailability(raw: string, orgSlug: string | null): Promise<UsernameAvailability> {
    return checkUsernameAvailability(this.repo, raw, orgSlug);
  }

  /** The role must belong to the caller's org and be active (an inactive role is unassignable). */
  private async validateAssignment(organizationId: bigint, roleId: bigint | undefined): Promise<void> {
    if (roleId) {
      const role = await this.repo.findRoleForOrg(organizationId, roleId);
      if (!role)
        throw new ValidationError('role_id does not belong to this organization', {
          role_id: roleId,
        });
      if (!role.is_active) throw new ValidationError('This role is inactive', { role_id: roleId });
    }
  }

  /** An owner's role is immutable, and a member cannot change their own role. */
  private assertRoleChangeAllowed(existing: MemberWithDetails, actingUserId: bigint): void {
    if (existing.is_owner) throw new ForbiddenError("Cannot change the owner's role");
    if (existing.user_id === actingUserId)
      throw new ForbiddenError('You cannot change your own role');
  }


  /**
   * POST /users/invite — add someone to the org (the portal's Add staff form, and each row of
   * the Excel import).
   *
   * Two ways in (`credential`):
   *  - `invite` (default): a one-time setup link. Emailed when they have an email and nobody
   *    said not to; always returned so the admin can paste it into WhatsApp/LINE instead.
   *  - `password`: the admin sets it now and the member is active at once — the only option
   *    for someone with no email who is standing at the counter. They are asked to replace it
   *    at first sign-in unless the admin unticked that.
   * An email that already has an account can only be invited — `account-provisioning.ts`.
   *
   * `sendEmail` mirrors `resendInvite`'s parameter one method below, for the same reason: the
   * bulk import creates up to a hundred memberships in one commit and must not fire a hundred
   * emails unless the operator asked for it. The membership is created either way — a pending
   * invite already holds a plan seat (see `billableSeatsWhere`) — so this only decides delivery,
   * and the caller can send later through the existing Resend Invite action. Defaulted `true`,
   * so `POST /users/invite` behaves exactly as it did.
   */
  async invite(
    organizationId: bigint,
    invitedById: bigint,
    input: InviteUserInput,
    sendEmail = true,
  ): Promise<InviteIssued> {
    await this.validateAssignment(organizationId, input.role_id);
    await branchService.assertAssignable(organizationId, input.branch_id);

    // Canonical already when it came through `inviteUserSchema`; the Excel import builds its
    // own input, so normalize again (idempotent).
    const email = input.email?.trim().toLowerCase() || null;
    const username = input.username ? normalizeUsername(input.username) : null;

    // Order matters: every check runs BEFORE any write. The seat check used to run after
    // `createInvitedUser`, so an invite rejected for hitting the cap left an orphan `User` row
    // behind — and that row then owned the email address, so the next attempt (after freeing a
    // seat) resolved to a shell account instead of creating a fresh one.
    const [byEmail, byUsername] = await Promise.all([
      email ? this.repo.findUserByEmail(email) : null,
      username ? this.repo.findUserByUsername(username) : null,
    ]);
    if (byEmail && (await this.repo.findMembershipByUser(organizationId, byEmail.id))) {
      throw new ConflictError('User is already a member of this organization');
    }
    const plan = planAccountProvisioning({
      email,
      username,
      credential: input.credential ?? 'invite',
      byEmail,
      byUsername,
      // Only worth a query when the table is about to answer "taken".
      usernameSuggestion:
        username && byUsername && !byEmail
          ? await suggestFreeUsername(
              this.repo,
              username,
              await this.repo.findOrgSlug(organizationId),
              username,
            )
          : null,
    });

    let passwordHash: string | null = null;
    if (plan.kind === 'create' && plan.withPassword) {
      if (!input.password) throw new BadRequestError('Enter a password, or choose "Setup link"');
      // bcrypt is CPU work, not a DB call — done before the transaction opens.
      passwordHash = await hashPassword(input.password);
    }
    const invite = passwordHash
      ? null
      : { ...generateOpaqueToken(), expiresAt: new Date(Date.now() + INVITE_TTL_MS) };
    const barcode =
      (input.barcode ?? '').trim() ||
      (await generateUniqueBarcode((c) => this.repo.barcodeExists(organizationId, c)));

    // The user row (when new), the membership, and the outbox row all commit together —
    // a failure anywhere in here (including a failed send) leaves NO orphan user and NO
    // orphan membership, rather than the old "user created, invite silently unsent" gap.
    return withTransaction(async (tx, scope) => {
      const repo = this.repo.withDb(tx);
      let userId: bigint;
      if (plan.kind === 'join') {
        // An existing account: joined as it is. Not one column of it is written — its name,
        // username and password belong to the person, and to every other shop they work at.
        userId = plan.userId;
      } else {
        try {
          const created = passwordHash
            ? await repo.createUserWithPassword({
                email,
                username,
                name: input.name ?? null,
                passwordHash,
                mustChangePassword: input.must_change_password ?? true,
              })
            : await repo.createInvitedUser({ email, username, name: input.name });
          userId = created.id;
        } catch (e) {
          throw identityRaceError(e) ?? e;
        }
      }
      let member: MemberWithDetails;
      try {
        member = await repo.createMembership({
          organization_id: organizationId,
          user_id: userId,
          role_id: input.role_id,
          staff_id: input.staff_id ?? null,
          staff_title: input.staff_title ?? null,
          staff_note: input.staff_note ?? null,
          unit: input.unit ?? null,
          branch_id: input.branch_id ?? null,
          barcode,
          invited_by_id: invitedById,
          invitation_token_hash: invite?.hash ?? null,
          invitation_expires_at: invite?.expiresAt ?? null,
          // A password-path member has nothing to accept: they are in from the start.
          accepted_at: invite ? null : new Date(),
        });
      } catch (e) {
        // Diagnosed via the pooled client, not `tx` — this is a read to explain the
        // failure, not part of the atomic write set, and throwing below still aborts
        // the outer transaction regardless of which connection produced the message.
        throw await this.mapBarcodeConflict(e, organizationId, barcode);
      }
      if (!invite) return this.issuedWithPassword(member);
      return this.issuedInvite(
        member,
        invite.token,
        invite.expiresAt,
        sendEmail && input.send_email !== false,
        scope,
      );
    });
  }

  /** Maps a barcode unique-violation to the trashed-conflict / duplicate error. */
  private async mapBarcodeConflict(e: unknown, organizationId: bigint, barcode?: string | null): Promise<unknown> {
    const trashed = await resolveTrashedConflict(e, {
      resource: 'users',
      field: 'barcode',
      value: barcode,
      noun: 'staff member',
      find: (v) => this.repo.findTrashedByBarcode(organizationId, v),
    });
    if (trashed) return trashed;
    return isUniqueViolation(e)
      ? new DuplicateBarcodeError('A staff member with this barcode already exists in the organization')
      : e;
  }

  /**
   * PATCH /users/:id — user-level fields: name / phone / avatar_url, and the sign-in details
   * username / email.
   *
   * The sign-in details are guarded by the managed-account rule, but only when they actually
   * CHANGE: the edit form posts them back unchanged when they are read-only, and that must not
   * turn a harmless rename of the owner into a 403.
   */
  async update(
    organizationId: bigint,
    userId: bigint,
    input: UpdateUserInput,
    actor?: CredentialsActor,
  ): Promise<UserView> {
    // Fetch the membership first so the update is scoped to this org (tenant isolation).
    const member = await this.repo.findMemberByUserId(organizationId, userId);
    if (!member) throw new NotFoundError('User not found');

    const data: Prisma.UserUncheckedUpdateInput = {};
    if (input.name !== undefined) data.name = input.name;
    if (input.phone !== undefined) data.phone = input.phone;
    if (input.avatar_url !== undefined) data.avatar_url = input.avatar_url;

    const identity = await this.identityChange(organizationId, member, input, actor);
    if (identity) Object.assign(data, identity.data);

    let updated;
    try {
      updated = await this.repo.updateUser(userId, data);
    } catch (e) {
      throw identityRaceError(e) ?? e;
    }
    if (identity) {
      recordAudit({
        action: AuditAction.UPDATE,
        severity: AuditSeverity.NOTICE,
        entityType: AUDIT_ENTITY.USER,
        entityId: userId,
        entityLabel: userLabel(updated),
        before: identity.before,
        after: identity.after,
      });
    }
    return withUserAvatar(toUserView(updated));
  }

  /**
   * The username / email half of PATCH /users/:id, or null when neither changes. The person
   * must keep at least one way to sign in, and each value must be free.
   */
  private async identityChange(
    organizationId: bigint,
    member: MemberWithDetails,
    input: UpdateUserInput,
    actor: CredentialsActor | undefined,
  ): Promise<{
    data: Prisma.UserUncheckedUpdateInput;
    before: Record<string, unknown>;
    after: Record<string, unknown>;
  } | null> {
    const user = member.user;
    const username = input.username === undefined ? user.username : input.username;
    const email = input.email === undefined ? user.email : input.email;
    if (username === user.username && email === user.email) return null;

    if (!actor) throw new ForbiddenError('Sign-in details can only be changed by an admin');
    await this.assertManaged(member, actor);
    if (!username && !email) {
      throw new BadRequestError('Keep a username or an email — it is how this person signs in');
    }

    const data: Prisma.UserUncheckedUpdateInput = {};
    if (username !== user.username) {
      const holder = username ? await this.repo.findUserByUsername(username) : null;
      if (username && holder && holder.id !== user.id) {
        throw new IdentityConflictError('That username is already taken', {
          field: 'username',
          reason: 'taken',
          suggestion: await suggestFreeUsername(
            this.repo,
            username,
            await this.repo.findOrgSlug(organizationId),
            username,
          ),
        });
      }
      data.username = username;
    }
    if (email !== user.email) {
      const holder = email ? await this.repo.findUserByEmail(email) : null;
      if (holder && holder.id !== user.id) {
        throw new IdentityConflictError('That email already belongs to another account', {
          field: 'email',
          reason: 'taken',
        });
      }
      Object.assign(data, {
        email,
        // Typed by an admin, not proven by a link: trusted enough to send a reset to, never
        // shown as verified.
        email_verified_at: null,
        // A half-finished self-service change and any reset link already mailed to the OLD
        // address die with it — whoever still reads that inbox must not get back in.
        pending_email: null,
        pending_email_token_hash: null,
        pending_email_expires_at: null,
        password_reset_token_hash: null,
        password_reset_expires_at: null,
      } satisfies Prisma.UserUncheckedUpdateInput);
    }
    return {
      data,
      before: { username: user.username, email: user.email },
      after: { username, email },
    };
  }

  /** PUT /users/:id/profile — staff identity of a membership. */
  async updateProfile(
    organizationId: bigint,
    userId: bigint,
    input: MemberProfileInput,
    actor?: CredentialsActor,
  ): Promise<MemberView> {
    const member = await this.repo.findMemberByUserId(organizationId, userId);
    if (!member) throw new NotFoundError('User not found');

    const scalars: Prisma.OrganizationMemberUncheckedUpdateInput = {
      staff_id: input.staff_id ?? null,
      staff_title: input.staff_title ?? null,
      staff_note: input.staff_note ?? null,
    };
    if (input.unit !== undefined) scalars.unit = input.unit;
    if (input.branch_id !== undefined) {
      await branchService.assertAssignable(organizationId, input.branch_id, member.branch_id);
      scalars.branch_id = input.branch_id;
    }
    // Shape/permission already cleared by `requireBarcodeWrite` on the route; here it is only
    // ever a pass-through of an already-validated value, same split as every other module.
    if (input.barcode !== undefined) scalars.barcode = (input.barcode ?? '').trim() || null;

    let updated: MemberWithDetails;
    try {
      updated = await this.repo.updateMembership(member.id, { scalars });
    } catch (e) {
      throw await this.mapBarcodeConflict(e, organizationId, scalars.barcode as string | null | undefined);
    }
    return this.presentOne(updated, actor);
  }

  /** POST /users/:id/role — assign a role (expires_at is not persisted, no column). */
  async assignRole(
    organizationId: bigint,
    userId: bigint,
    actingUserId: bigint,
    input: AssignRoleInput,
    actor?: CredentialsActor,
  ): Promise<MemberView> {
    const member = await this.repo.findMemberByUserId(organizationId, userId);
    if (!member) throw new NotFoundError('User not found');
    this.assertRoleChangeAllowed(member, actingUserId);
    await this.validateAssignment(organizationId, input.role_id);
    const updated = await this.repo.updateMembership(member.id, {
      scalars: { role_id: input.role_id },
    });
    return this.presentOne(updated, actor);
  }

  /**
   * POST /users/:id/deactivate — set the user's PLATFORM-WIDE status to INACTIVE.
   *
   * Legacy (the portal uses the org-scoped `/status`). `User.status` locks the person out of
   * every shop, and `activate` can lift a suspension NAFRI staff imposed — so both are held to
   * the managed-account rule: only for someone who belongs to this org alone.
   */
  async deactivate(
    organizationId: bigint,
    userId: bigint,
    actor: CredentialsActor,
  ): Promise<UserView> {
    const member = await this.repo.findMemberByUserId(organizationId, userId);
    if (!member) throw new NotFoundError('User not found');
    if (member.user_id === actor.userId) throw new ForbiddenError('You cannot deactivate yourself');
    await this.assertManaged(member, actor);
    return withUserAvatar(toUserView(await this.repo.setUserStatus(userId, 'INACTIVE')));
  }

  /** POST /users/:id/activate — set the user's PLATFORM-WIDE status to ACTIVE. See `deactivate`. */
  async activate(organizationId: bigint, userId: bigint, actor: CredentialsActor): Promise<UserView> {
    const member = await this.repo.findMemberByUserId(organizationId, userId);
    if (!member) throw new NotFoundError('User not found');
    await this.assertManaged(member, actor);
    return withUserAvatar(toUserView(await this.repo.setUserStatus(userId, 'ACTIVE')));
  }

  /**
   * POST /users/:id/status — set the ORG-scoped member status (activate / deactivate /
   * suspend, with a reason). Unlike activate/deactivate this touches only the membership,
   * never the platform-wide User.status, so it can't lock the person out of other orgs.
   */
  async setStatus(
    organizationId: bigint,
    userId: bigint,
    actingUserId: bigint,
    input: SetUserStatusInput,
    actor?: CredentialsActor,
  ): Promise<MemberView> {
    const member = await this.repo.findMemberByUserId(organizationId, userId);
    if (!member) throw new NotFoundError('User not found');
    if (member.user_id === actingUserId)
      throw new ForbiddenError('You cannot change your own status');
    if (member.is_owner && input.status !== 'ACTIVE')
      throw new ForbiddenError('The organization owner cannot be deactivated or suspended');
    const updated = await this.repo.setMemberStatus(member.id, input.status, input.reason ?? null);
    return this.presentOne(updated, actor);
  }

  /** GET /users/:id/sessions — the devices a member is signed in on (security tab). */
  async listSessions(organizationId: bigint, userId: bigint): Promise<SessionListView> {
    const member = await this.repo.findMemberByUserId(organizationId, userId);
    if (!member) throw new NotFoundError('User not found');
    return meService.listSessions(userId, null);
  }

  /**
   * DELETE /users/:id/sessions/:sessionId — sign a member out of one device. Same managed-account
   * rule as the other credential actions; your own sessions are managed in My Account.
   */
  async revokeSession(
    organizationId: bigint,
    userId: bigint,
    sessionId: bigint,
    actor: CredentialsActor,
  ): Promise<void> {
    const member = await this.repo.findMemberByUserId(organizationId, userId);
    if (!member) throw new NotFoundError('User not found');
    if (member.user_id === actor.userId)
      throw new ForbiddenError('Manage your own sessions in My Account');
    await this.assertManaged(member, actor);
    await meService.revokeSessionOf(userId, sessionId);
    recordAudit({
      action: AuditAction.UPDATE,
      severity: AuditSeverity.NOTICE,
      entityType: AUDIT_ENTITY.USER,
      entityId: userId,
      entityLabel: userLabel(member.user),
      after: { action: 'session_revoked_by_admin', session_id: sessionId },
    });
  }

  /**
   * POST /users/:id/reset-mfa — clear a member's two-factor enrollment (lost device etc.).
   * Self is refused: use My Account to manage your own MFA. So is anyone outside the
   * managed-account rule — clearing the owner's 2FA would leave their account one password
   * away from anyone who knows it.
   */
  async resetMfa(
    organizationId: bigint,
    userId: bigint,
    actor: CredentialsActor,
  ): Promise<MemberView> {
    const member = await this.repo.findMemberByUserId(organizationId, userId);
    if (!member) throw new NotFoundError('User not found');
    if (member.user_id === actor.userId)
      throw new ForbiddenError('Manage your own two-factor authentication in My Account');
    await this.assertManaged(member, actor);
    await this.repo.clearMfa(userId);
    recordAudit({
      action: AuditAction.UPDATE,
      severity: AuditSeverity.NOTICE,
      entityType: AUDIT_ENTITY.USER,
      entityId: userId,
      entityLabel: userLabel(member.user),
      after: { action: 'mfa_reset_by_admin' },
    });
    const fresh = await this.repo.findMemberByUserId(organizationId, userId);
    return this.presentOne(fresh ?? member, actor);
  }

  /**
   * POST /users/:id/send-password-reset — issue a reset link for a member.
   *
   * Who sees the link depends on the managed-account rule. For a member this admin manages it
   * is returned to copy/share (the only way to reach someone with no email); for anyone else —
   * the owner, someone who also works at another shop, a fellow user-manager — it goes ONLY to
   * their own inbox, exactly like "Forgot password". Returning it to the admin regardless was
   * an account takeover: opening the link sets that person's password everywhere.
   *
   * The link is SINGLE-USE and dies the moment a password is set with it; issuing another
   * one overwrites this grant, so the previous link stops working immediately.
   */
  async sendPasswordReset(
    organizationId: bigint,
    userId: bigint,
    actor: CredentialsActor,
  ): Promise<PasswordResetIssued> {
    const member = await this.repo.findMemberByUserId(organizationId, userId);
    if (!member) throw new NotFoundError('User not found');
    if (!member.accepted_at) throw credentialsRefusalError('pending');
    const [refusal] = await this.refusals([member], actor, { requireAccepted: true });
    const email = member.user?.email ?? null;
    // Not theirs to manage and nowhere to send it: nothing an admin can do here.
    if (refusal && !email) throw credentialsRefusalError(refusal);

    const grant = issueResetGrant();
    // No origin override: the target is by definition an org member (this is the tenant
    // admin's users list), so the tenant app is always correct regardless of the actor.
    const resetUrl = buildResetUrl(grant.token);
    // The grant write and the outbox row commit together — see notify.email.ts's docblock.
    // A failure here means neither exists, so the admin's screen shows an error rather
    // than a "copy this link" that quietly outlives a reset nobody was actually sent.
    await withTransaction(async (tx, { afterCommit }) => {
      await this.repo.withDb(tx).setPasswordResetGrant(userId, grant.hash, grant.expiresAt);
      if (email) {
        await sendPasswordResetMail(
          { to: email, resetUrl, expiresAt: grant.expiresAt, userId, organizationId },
          { tx, afterCommit },
        );
      }
    });
    recordAudit({
      action: AuditAction.UPDATE,
      severity: AuditSeverity.NOTICE,
      entityType: AUDIT_ENTITY.USER,
      entityId: userId,
      entityLabel: userLabel(member.user),
      after: { action: 'reset_link_issued', emailed: email !== null, link_shown: !refusal },
    });
    return {
      reset_url: refusal ? null : resetUrl,
      expires_in: env.resetTtlSec,
      emailed: email !== null,
    };
  }

  /**
   * POST /users/:id/set-password — an admin sets a managed member's password: the way back in
   * for someone with no email who forgot theirs.
   *
   * Refused for a pending invitee: their setup link verifies against any stored hash
   * (`authService.acceptInvite`), so setting one would break the link they were sent.
   * Everyone signed in as them is signed out, and by default they must choose their own
   * password at their next sign-in — the admin knows this one.
   */
  async setPassword(
    organizationId: bigint,
    userId: bigint,
    input: SetPasswordInput,
    actor: CredentialsActor,
  ): Promise<MemberView> {
    const member = await this.repo.findMemberByUserId(organizationId, userId);
    if (!member) throw new NotFoundError('User not found');
    await this.assertManaged(member, actor, { requireAccepted: true });

    const mustChange = input.must_change_password ?? true;
    await this.repo.setPasswordByAdmin(userId, await hashPassword(input.password), mustChange);
    await authService.revokeAllSessionsByAdmin(userId);
    recordAudit({
      action: AuditAction.UPDATE,
      severity: AuditSeverity.NOTICE,
      entityType: AUDIT_ENTITY.USER,
      entityId: userId,
      entityLabel: userLabel(member.user),
      // No key may contain "password" — the redactor would blank the very fact recorded.
      after: { action: 'sign_in_reset_by_admin', change_required: mustChange },
    });
    const fresh = await this.repo.findMemberByUserId(organizationId, userId);
    return this.presentOne(fresh ?? member, actor);
  }

  // ── Staff badge (barcode + QR scan credential) ──────────────────────────────
  //
  // Token shape is `randomUUID()` with dashes stripped, with expiry-mode columns and a
  // "regenerate rotates the token, generate mints or re-mints it" split. The token column
  // `badge_token` is NEVER read by an unauthenticated route — see the schema comment on
  // `OrganizationMember.badge_token`.

  private badgeExpiresAt(mode: 'NONE' | 'EXPIRE_AT', expiresAt: string | null | undefined): Date | null {
    if (mode === 'NONE') return null;
    if (!expiresAt) throw new BadRequestError('expires_at is required for EXPIRE_AT mode');
    return new Date(expiresAt);
  }

  private toBadgeView(m: {
    id: bigint;
    barcode: string | null;
    badge_token: string | null;
    badge_expiry_mode: string;
    badge_expires_at: Date | null;
    badge_generated_at: Date | null;
  }): BadgeView {
    const isExpired =
      m.badge_expiry_mode === 'EXPIRE_AT' && m.badge_expires_at != null && m.badge_expires_at.getTime() <= Date.now();
    return {
      member_id: m.id,
      barcode: m.barcode,
      qr_payload: m.badge_token,
      expiry_mode: m.badge_expiry_mode,
      expires_at: m.badge_expires_at?.toISOString() ?? null,
      generated_at: m.badge_generated_at?.toISOString() ?? null,
      is_expired: isExpired,
    };
  }

  /** GET /users/:id/badge — 404 if the member has never had a badge generated. */
  async getBadge(organizationId: bigint, userId: bigint): Promise<BadgeView> {
    const row = await this.repo.findBadgeByUserId(organizationId, userId);
    if (!row) throw new NotFoundError('User not found');
    if (!row.badge_token) throw new NotFoundError('This staff member has no badge yet');
    return this.toBadgeView(row);
  }

  /**
   * One retry, minting a fresh token, if the write collides on `badge_token` (astronomically unlikely for a 32-hex-char value, but the
   * established idiom retries rather than trusts luck). A collision on `barcode` is a different
   * failure — not fixed by a new token — and is mapped to the trashed-conflict / duplicate error
   * every other barcode write in this codebase surfaces.
   */
  private async writeBadgeWithRetry(
    organizationId: bigint,
    userId: bigint,
    data: {
      barcode?: string;
      badge_token: string;
      badge_expiry_mode: string;
      badge_expires_at: Date | null;
      badge_generated_at: Date;
    },
  ): Promise<NonNullable<Awaited<ReturnType<UsersRepository['writeBadge']>>>> {
    let payload = data;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const result = await this.repo.writeBadge(organizationId, userId, payload);
        if (!result) throw new NotFoundError('User not found');
        return result;
      } catch (e) {
        if (e instanceof NotFoundError) throw e;
        if (isUniqueViolation(e) && attempt === 0) {
          payload = { ...payload, badge_token: randomUUID().replace(/-/g, '') };
          continue;
        }
        throw await this.mapBarcodeConflict(e, organizationId, payload.barcode);
      }
    }
    throw new ServiceUnavailableError('Failed to allocate a unique badge token');
  }

  /** POST /users/:id/badge — mint a badge (and a barcode, if the member has none). */
  async generateBadge(organizationId: bigint, userId: bigint, input: BadgeGenerateInput): Promise<BadgeView> {
    const existing = await this.repo.findBadgeByUserId(organizationId, userId);
    if (!existing) throw new NotFoundError('User not found');

    const mode = input.expiry_mode ?? 'NONE';
    const updated = await this.writeBadgeWithRetry(organizationId, userId, {
      badge_token: randomUUID().replace(/-/g, ''),
      badge_expiry_mode: mode,
      badge_expires_at: this.badgeExpiresAt(mode, input.expires_at),
      badge_generated_at: new Date(),
      ...(existing.barcode
        ? {}
        : { barcode: await generateUniqueBarcode((c) => this.repo.barcodeExists(organizationId, c)) }),
    });
    return this.toBadgeView(updated);
  }

  /**
   * POST /users/:id/badge/regenerate — rotate the token only. Preserves the expiry
   * configuration and the barcode. The old printed card's QR dies the instant this returns —
   * there is no grace window.
   */
  async regenerateBadge(organizationId: bigint, userId: bigint): Promise<BadgeView> {
    const existing = await this.repo.findBadgeByUserId(organizationId, userId);
    if (!existing) throw new NotFoundError('User not found');
    if (!existing.badge_token) throw new NotFoundError('This staff member has no badge yet — generate one first');

    const updated = await this.writeBadgeWithRetry(organizationId, userId, {
      badge_token: randomUUID().replace(/-/g, ''),
      badge_expiry_mode: existing.badge_expiry_mode,
      badge_expires_at: existing.badge_expires_at,
      badge_generated_at: new Date(),
    });
    return this.toBadgeView(updated);
  }

  /**
   * Resolve a scanned code (barcode OR badge QR token — the caller doesn't know which
   * symbology produced the string) to its member. The one entry point for every badge-scan
   * consumer, which all call through here, never the repository directly — cross-feature
   * reads go through a service, not another feature's repository.
   *
   * Returns the MINIMUM identity a scan needs (member id, user id, name, avatar) — never
   * email, role grants or PIN state. A client resolving a colleague's badge
   * must not learn anything about that colleague beyond "this is who scanned."
   */
  async resolveBadge(organizationId: bigint, code: string): Promise<BadgeResolveResult> {
    const trimmed = code.trim();
    if (!trimmed) return { verdict: 'INVALID' };

    const row = await this.repo.findByBarcodeOrBadgeToken(organizationId, trimmed);
    if (!row || !row.user || row.user.deleted_at !== null) {
      const trashed = await this.repo.findTrashedByBarcodeOrBadgeToken(organizationId, trimmed);
      return { verdict: trashed ? 'TRASHED' : 'NOT_FOUND' };
    }

    const isExpired =
      row.badge_expiry_mode === 'EXPIRE_AT' &&
      row.badge_expires_at != null &&
      row.badge_expires_at.getTime() <= Date.now();
    if (isExpired) return { verdict: 'EXPIRED' };

    return {
      verdict: 'MATCHED',
      member: {
        member_id: row.id,
        user_id: row.user.id,
        name: row.user.name,
        // A stored avatar is an internal storage key on a private bucket — every OTHER
        // serializer that returns one re-signs it first (see `resolveAvatarUrl`'s docblock),
        // and a scan result is no different once a caller (kiosk, approver picker) displays it.
        avatar_url: await resolveAvatarUrl(row.user.avatar_url),
      },
    };
  }

  async remove(organizationId: bigint, userId: bigint, actingUserId: bigint): Promise<void> {
    const existing = await this.repo.findMemberByUserId(organizationId, userId);
    if (!existing) throw new NotFoundError('User not found');
    if (existing.is_owner) throw new ForbiddenError('Cannot remove the organization owner');
    if (existing.user_id === actingUserId) throw new ForbiddenError('You cannot remove yourself');
    await removeMembership(this.repo, existing);
  }

  /**
   * Re-issue an invite for a still-pending membership (resolved by membership id).
   *
   * `sendEmail: false` backs the console's "copy invite link" action: the token still
   * rotates (the old link dies either way — only its hash is stored, so a link can never
   * be read back), but the invitee is not mailed again just because an admin wanted the
   * URL to paste into a chat.
   */
  async resendInvite(
    organizationId: bigint,
    memberId: bigint,
    sendEmail = true,
  ): Promise<InviteIssued> {
    const existing = await this.repo.findMember(organizationId, memberId);
    if (!existing) throw new NotFoundError('User not found');
    if (existing.accepted_at)
      throw new ConflictError('This member has already accepted their invite');
    const { token, hash } = generateOpaqueToken();
    const expiresAt = new Date(Date.now() + INVITE_TTL_MS);
    // The new token and the outbox row commit together — a failed send leaves the OLD
    // token still live, rather than burning it for a link that was never mailed.
    return withTransaction(async (tx, scope) => {
      const member = await this.repo.withDb(tx).regenerateInvite(memberId, hash, expiresAt);
      return this.issuedInvite(member, token, expiresAt, sendEmail, scope);
    });
  }

  /**
   * POST /users/accept-invite — public. Mirrors the auth accept-invite flow
   * (validate token, set password, mark membership accepted, auto-login) by
   * delegating to the auth service so the token-pair response matches /auth.
   */
  async acceptInvite(input: AcceptInviteInput, meta: RequestMeta): Promise<AcceptedInvite> {
    return authService.acceptInvite(input, meta);
  }

  /**
   * The single exit for both invite paths (first issue and resend), so delivery can't
   * drift between them. Always called from inside the caller's transaction (`scope` is
   * `invite()`/`resendInvite()`'s own `withTransaction` scope) — a failed send now aborts
   * that transaction rather than being swallowed, so a created membership is never left
   * stranded next to a mail that silently never went out.
   *
   * `invite_emailed` means "an email was requested and the outbox row committed" — i.e.
   * queued for delivery, not confirmed delivered. It is false when `sendEmail` was false or
   * the person has no email (a username-only account: the link is theirs to paste into a
   * chat); there is no more "attempted and failed" case to report, because that case now
   * throws instead of returning.
   */
  private async issuedInvite(
    member: MemberWithDetails,
    token: string,
    expiresAt: Date,
    sendEmail: boolean,
    scope: TxScope,
  ): Promise<InviteIssued> {
    const inviteUrl = buildInviteUrl(token);
    const invitedByName = member.invited_by?.name ?? null;
    const email = member.user.email;
    const emailed = sendEmail && email !== null;
    if (emailed) {
      await sendUserInvite(
        {
          to: email,
          inviteUrl,
          organizationName: member.organization?.name ?? 'your organization',
          expiresAt,
          invitedByName,
          // The invitee's account was created moments ago and has no preferences row,
          // so this resolves to the ORG locale — see `resolveLocale`.
          userId: member.user.id,
          organizationId: member.organization_id,
        },
        { tx: scope.tx, afterCommit: scope.afterCommit },
      );
    }

    return {
      user: await withUserAvatar(toUserView(member.user)),
      member_id: member.id,
      credential: 'invite',
      invite_token: token,
      invite_url: inviteUrl,
      invitation_expires_at: expiresAt.toISOString(),
      invite_emailed: emailed,
    };
  }

  /** The password path's exit: active already, no link, nothing sent. */
  private async issuedWithPassword(member: MemberWithDetails): Promise<InviteIssued> {
    return {
      user: await withUserAvatar(toUserView(member.user)),
      member_id: member.id,
      credential: 'password',
      invite_token: null,
      invite_url: null,
      invitation_expires_at: null,
      invite_emailed: false,
    };
  }
}

export const usersService = new UsersService();
