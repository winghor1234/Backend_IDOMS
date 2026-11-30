import type { Prisma } from '@/generated/prisma/client';
import { AuditAction, AuditSeverity } from '@/generated/prisma/client';
import { recordAudit } from '@/common/audit';
import { BadRequestError, ConflictError, NotFoundError, ValidationError } from '@/common/errors';
import { hashPassword } from '@/common/utils/password';
import { paginate, type Paginated } from '@/common/utils/pagination';
import { resolveAvatarUrl } from '@/infra/storage/avatar';
import { withTransaction } from '@/infra/prisma';
import type { TxScope } from '@/infra/prisma/transaction';
import { generateOpaqueToken } from '@/access/tokens';
import { INVITE_TTL_MS, UserStatus } from '@/config/constants';
import { env } from '@/config/env';
import { buildInviteUrl } from '@/infra/notify/links/invite-link';
import { buildResetUrl } from '@/infra/notify/links/reset-link';
import {
  sendPasswordReset as sendPasswordResetMail,
  sendUserInvite,
} from '@/infra/notify/notify.email';
import { issueResetGrant } from '@/modules/auth/password-reset';
import { identityRaceError, planAccountProvisioning } from '@/modules/users/account-provisioning';
import {
  checkUsernameAvailability,
  suggestFreeUsername,
  type UsernameAvailability,
} from '@/modules/users/username-availability';
import {
  type MemberWithDetails,
  type UsersRepository,
  usersRepository,
} from '@/modules/users/users.repository';
import { removeMembership } from '@/modules/users/users.service';
import {
  type PlatformAdminRepository,
  platformAdminRepository,
} from '@/modules/platform-admin/platform-admin.repository';
import type {
  CreateMemberInput,
  ListMembersQuery,
  MemberStatusInput,
  UpdateMemberInput,
} from '@/modules/platform-admin/platform-admin.schema';
import type {
  AdminInviteIssued,
  AdminOrgMember,
  AdminOrgMemberCreated,
  AdminPasswordResetIssued,
  GenericOk,
} from '@/modules/platform-admin/platform-admin.types';

const OK: GenericOk = { ok: true };

/** Map a loaded membership to the console's member row. Status derivation matches users.service.toView. */
function toMember(m: MemberWithDetails): AdminOrgMember {
  const status = !m.accepted_at
    ? 'PENDING'
    : m.user && m.user.status !== 'ACTIVE'
      ? m.user.status
      : m.status;
  return {
    member_id: m.id,
    user_id: m.user?.id ?? '',
    email: m.user?.email ?? null,
    username: m.user?.username ?? null,
    name: m.user?.name ?? null,
    phone: m.user?.phone ?? null,
    avatar_url: m.user?.avatar_url ?? null,
    status,
    status_reason: m.status_reason,
    role: m.role ? { id: m.role.id, name: m.role.name, is_system: m.role.is_system } : null,
    role_id: m.role_id,
    is_owner: m.is_owner,
    staff_title: m.staff_title,
    invited_at: m.invited_at.toISOString(),
    invitation_expires_at: m.invitation_expires_at?.toISOString() ?? null,
    accepted_at: m.accepted_at?.toISOString() ?? null,
    last_active_at: m.last_active_at?.toISOString() ?? null,
    last_login_at: m.user?.last_login_at?.toISOString() ?? null,
    must_change_password: m.user?.must_change_password ?? false,
  };
}

/**
 * Re-sign the member's avatar pointer: an internal storage key becomes a fresh, loadable
 * URL. The console renders `avatar_url` as-is, so an unresolved key or an expired presigned
 * URL would show a broken image (and fall back to initials).
 */
async function withAvatar(m: AdminOrgMember): Promise<AdminOrgMember> {
  m.avatar_url = await resolveAvatarUrl(m.avatar_url);
  return m;
}

/**
 * Per-org member management for the platform console — the surface behind "create user
 * to organization". Cross-org and staff-gated (no `requirePermission`, org comes from the
 * path, never a JWT claim), so it reuses `usersRepository` directly rather than the
 * tenant-scoped `usersService`.
 *
 * The owner-protection and credential rules mirror `organizations.service`: an existing
 * account is never handed a staff-set password, and the org owner cannot be suspended or
 * removed here (that is ownership transfer, a separate danger-zone action).
 */
export class MembersService {
  constructor(
    private readonly users: UsersRepository = usersRepository,
    private readonly platform: PlatformAdminRepository = platformAdminRepository,
  ) {}

  private async requireOrg(orgId: bigint) {
    const org = await this.platform.findOrg(orgId);
    if (!org || org.deleted_at) throw new NotFoundError('Organization not found');
    return org;
  }

  /**
   * Invite delivery, shared by create and resend. Called from inside the caller's own
   * transaction (`scope`) — see `notify.email.ts`'s docblock — so a failed send now
   * aborts that transaction rather than degrading to "copy the link" while a membership
   * (or a freshly regenerated token) is left committed next to a mail that never went out.
   * `emailed` is true whenever an email was actually requested and the outbox write
   * succeeded — queued for delivery, not confirmed delivered. A member with no email (`to`
   * null) gets nothing sent: the link in the response is the only way it reaches them.
   */
  private async deliverInvite(
    params: {
      to: string | null;
      token: string;
      expiresAt: Date;
      organizationName: string;
      organizationId: bigint;
      userId?: bigint | null;
    },
    scope: TxScope,
  ): Promise<{ inviteUrl: string; emailed: boolean }> {
    const inviteUrl = buildInviteUrl(params.token);
    if (!params.to) return { inviteUrl, emailed: false };
    await sendUserInvite(
      {
        to: params.to,
        inviteUrl,
        organizationName: params.organizationName,
        expiresAt: params.expiresAt,
        organizationId: params.organizationId,
        userId: params.userId ?? null,
      },
      { tx: scope.tx, afterCommit: scope.afterCommit },
    );
    return { inviteUrl, emailed: true };
  }

  /** GET /platform/users/username-available — the console create forms' live check. */
  usernameAvailability(raw: string): Promise<UsernameAvailability> {
    return checkUsernameAvailability(this.users, raw);
  }

  async listMembers(orgId: bigint, query: ListMembersQuery): Promise<Paginated<AdminOrgMember>> {
    await this.requireOrg(orgId);
    const [rows, total] = await this.users.listMembers(orgId, {
      limit: query.limit,
      offset: query.offset,
      q: query.search,
      status: query.status,
      role_id: query.role_id,
    });
    const members = await Promise.all(rows.map((m) => withAvatar(toMember(m))));
    return paginate(members, total, { limit: query.limit, offset: query.offset });
  }

  async createMember(
    actorUserId: bigint,
    orgId: bigint,
    input: CreateMemberInput,
  ): Promise<AdminOrgMemberCreated> {
    const org = await this.requireOrg(orgId);
    await this.validateRole(orgId, input.role_id);

    // Canonical already (zod): trimmed + lowercased, blank → null. At least one is set.
    const email = input.email ?? null;
    const username = input.username ?? null;
    const [existing, byUsername] = await Promise.all([
      email ? this.users.findUserByEmail(email) : null,
      username ? this.users.findUserByUsername(username) : null,
    ]);
    if (existing?.deleted_at) {
      throw new ConflictError('That email belongs to a deleted account');
    }
    if (existing && (await this.users.findMembershipByUser(orgId, existing.id))) {
      throw new ConflictError('That user is already a member of this organization');
    }
    // The shared create table (`users/account-provisioning.ts`): an existing account is only
    // ever invited, never handed a staff-set password; a taken username is a 409.
    const provision = planAccountProvisioning({
      email,
      username,
      credential: input.credential,
      byEmail: existing,
      byUsername,
      usernameSuggestion:
        username && byUsername && !existing
          ? await suggestFreeUsername(this.users, username, org.slug, username)
          : null,
    });

    const tempPassword =
      provision.kind === 'create' && provision.withPassword ? (input.password ?? null) : null;
    // Hashing is CPU work, not a DB call — done before the transaction so the lock it
    // will hold below doesn't also wait on bcrypt.
    const hashedPassword = tempPassword ? await hashPassword(tempPassword) : null;

    // The user row (when new), the membership, and — for an invite — the outbox row all
    // commit together. See notify.email.ts's docblock for why.
    const { member, rawToken, invitationExpiresAt, delivery } = await withTransaction(
      async (tx, scope) => {
        const users = this.users.withDb(tx);
        let userId: bigint;
        let invitationTokenHash: string | null = null;
        let rawToken: string | null = null;
        let invitationExpiresAt: Date | null = null;
        let acceptedAt: Date | null = null;

        if (provision.kind === 'join') {
          userId = provision.userId;
          ({ token: rawToken, hash: invitationTokenHash } = generateOpaqueToken());
          invitationExpiresAt = new Date(Date.now() + INVITE_TTL_MS);
        } else if (hashedPassword) {
          const created = await users
            .createUserWithPassword({
              email,
              username,
              name: input.name ?? null,
              passwordHash: hashedPassword,
              mustChangePassword: input.must_change_password ?? true,
            })
            .catch((e: unknown) => {
              throw identityRaceError(e) ?? e;
            });
          userId = created.id;
          acceptedAt = new Date();
        } else {
          const created = await users
            .createInvitedUser({ email, username, name: input.name })
            .catch((e: unknown) => {
              throw identityRaceError(e) ?? e;
            });
          userId = created.id;
          ({ token: rawToken, hash: invitationTokenHash } = generateOpaqueToken());
          invitationExpiresAt = new Date(Date.now() + INVITE_TTL_MS);
        }

        const member = await users.createStaffMembership({
          organization_id: orgId,
          user_id: userId,
          role_id: input.role_id,
          staff_title: input.staff_title ?? null,
          invited_by_id: actorUserId,
          invitation_token_hash: invitationTokenHash,
          invitation_expires_at: invitationExpiresAt,
          accepted_at: acceptedAt,
        });

        const delivery =
          rawToken && invitationExpiresAt
            ? await this.deliverInvite(
                {
                  to: email,
                  token: rawToken,
                  expiresAt: invitationExpiresAt,
                  organizationName: org.name,
                  organizationId: orgId,
                  userId,
                },
                scope,
              )
            : null;

        return { member, rawToken, invitationExpiresAt, delivery };
      },
    );

    // After the transaction, not before/during: the audit trail should only ever describe
    // a member that actually persisted.
    this.record(actorUserId, orgId, member.id, AuditAction.CREATE, null, {
      email,
      username,
      role_id: input.role_id,
      credential: rawToken ? 'invite' : 'password',
    });

    return {
      member: await withAvatar(toMember(member)),
      invite_token: rawToken,
      invite_url: delivery?.inviteUrl ?? null,
      invitation_expires_at: invitationExpiresAt?.toISOString() ?? null,
      invite_emailed: delivery?.emailed ?? false,
      temp_password: tempPassword,
    };
  }

  async updateMember(
    actorUserId: bigint,
    orgId: bigint,
    memberId: bigint,
    input: UpdateMemberInput,
  ): Promise<AdminOrgMember> {
    const member = await this.users.findMember(orgId, memberId);
    if (!member) throw new NotFoundError('Member not found');
    await this.validateRole(orgId, input.role_id);

    // User-level fields.
    const userData: Prisma.UserUncheckedUpdateInput = {};
    if (input.name !== undefined) userData.name = input.name;
    if (input.phone !== undefined) userData.phone = input.phone;
    if (Object.keys(userData).length && member.user_id)
      await this.users.updateUser(member.user_id, userData);

    // Membership-level fields.
    const scalars: Prisma.OrganizationMemberUncheckedUpdateInput = {};
    if (input.role_id !== undefined) scalars.role_id = input.role_id;
    if (input.staff_title !== undefined) scalars.staff_title = input.staff_title;
    if (Object.keys(scalars).length) {
      await this.users.updateMembership(memberId, { scalars });
    }

    const fresh = await this.users.findMember(orgId, memberId);
    if (!fresh) throw new NotFoundError('Member not found');
    this.record(actorUserId, orgId, memberId, AuditAction.UPDATE, null, { ...input });
    return withAvatar(toMember(fresh));
  }

  async setStatus(
    actorUserId: bigint,
    orgId: bigint,
    memberId: bigint,
    input: MemberStatusInput,
  ): Promise<GenericOk> {
    const member = await this.users.findMember(orgId, memberId);
    if (!member) throw new NotFoundError('Member not found');
    if (member.is_owner) throw new BadRequestError('The organization owner cannot be deactivated');
    if (member.user_id === actorUserId)
      throw new BadRequestError('You cannot change your own status');

    await this.users.setMemberStatus(memberId, input.status, input.reason);
    this.record(
      actorUserId,
      orgId,
      memberId,
      AuditAction.UPDATE,
      { status: member.status },
      {
        status: input.status,
        reason: input.reason,
      },
    );
    return OK;
  }

  async resendInvite(
    actorUserId: bigint,
    orgId: bigint,
    memberId: bigint,
  ): Promise<AdminInviteIssued> {
    const org = await this.requireOrg(orgId);
    const member = await this.users.findMember(orgId, memberId);
    if (!member) throw new NotFoundError('Member not found');
    if (member.accepted_at)
      throw new BadRequestError('This member has already accepted their invite');

    const { token, hash } = generateOpaqueToken();
    const expiresAt = new Date(Date.now() + INVITE_TTL_MS);
    // The new token and the outbox row commit together — a failed send leaves the OLD
    // token still live, rather than burning it for a link that was never mailed.
    const delivery = await withTransaction(async (tx, scope) => {
      await this.users.withDb(tx).regenerateInvite(memberId, hash, expiresAt);
      return this.deliverInvite(
        {
          to: member.user?.email ?? null,
          token,
          expiresAt,
          organizationName: org.name,
          organizationId: orgId,
          userId: member.user_id,
        },
        scope,
      );
    });
    this.record(actorUserId, orgId, memberId, AuditAction.UPDATE, null, null);
    return {
      invite_token: token,
      invite_url: delivery.inviteUrl,
      invitation_expires_at: expiresAt.toISOString(),
      invite_emailed: delivery.emailed,
    };
  }

  /**
   * Issue a password reset for a member — the console's answer to "the owner is locked out".
   *
   * Distinct from the tenant-side `POST /users/:id/send-password-reset`: that one takes its
   * org from the caller's auth context and is gated on org RBAC, neither of which a staff
   * JWT has. Same grant primitive though, so the two flows share the ONE reset slot on the
   * user and each supersedes the other.
   *
   * Unlike the tenant endpoint, this refuses up front when the account can't actually use
   * the link (unaccepted invite, inactive user) rather than handing over one that dies at
   * redemption — a staffer needs to know now that they must lift the suspension first.
   */
  async sendPasswordReset(
    actorUserId: bigint,
    orgId: bigint,
    memberId: bigint,
  ): Promise<AdminPasswordResetIssued> {
    await this.requireOrg(orgId);
    const member = await this.users.findMember(orgId, memberId);
    if (!member) throw new NotFoundError('Member not found');
    if (!member.accepted_at) {
      throw new BadRequestError(
        'This member has not accepted their invite yet — re-send the invite instead',
      );
    }
    // No email is fine here: the link below is how a staffer gets a username-only member
    // back in. Nothing is sent in that case.
    const email = member.user?.email ?? null;
    if (member.user?.status !== UserStatus.ACTIVE) {
      throw new BadRequestError('This account is not active');
    }

    const grant = issueResetGrant();
    // No origin override: the ACTOR is platform staff, but the TARGET is always an
    // OrganizationMember, so the tenant app is correct here too. (userSummarySelect
    // deliberately omits is_platform_staff for this reason — it isn't the right question.)
    const resetUrl = buildResetUrl(grant.token);

    // The grant write and the outbox row commit together — see notify.email.ts's docblock.
    await withTransaction(async (tx, scope) => {
      await this.users.withDb(tx).setPasswordResetGrant(member.user_id, grant.hash, grant.expiresAt);
      if (email) {
        await sendPasswordResetMail(
          { to: email, resetUrl, expiresAt: grant.expiresAt, userId: member.user_id, organizationId: orgId },
          scope,
        );
      }
    });

    this.record(actorUserId, orgId, memberId, AuditAction.UPDATE, null, {
      action: 'password_reset_issued',
      emailed: email !== null,
    });

    return { reset_url: resetUrl, expires_in: env.resetTtlSec, emailed: email !== null };
  }

  async removeMember(actorUserId: bigint, orgId: bigint, memberId: bigint): Promise<GenericOk> {
    const member = await this.users.findMember(orgId, memberId);
    if (!member) throw new NotFoundError('Member not found');
    if (member.is_owner) throw new BadRequestError('The organization owner cannot be removed');
    if (member.user_id === actorUserId) throw new BadRequestError('You cannot remove yourself');

    // Shared with the tenant remove: also signs them out of THIS org (only).
    await removeMembership(this.users, member);
    this.record(
      actorUserId,
      orgId,
      memberId,
      AuditAction.DELETE,
      { email: member.user?.email ?? null, username: member.user?.username ?? null },
      null,
    );
    return OK;
  }

  // ── Helpers ───────────────────────────────────────────────────────────────


  private async validateRole(orgId: bigint, roleId: bigint | undefined): Promise<void> {
    if (roleId) {
      const role = await this.users.findRoleForOrg(orgId, roleId);
      if (!role)
        throw new ValidationError('role_id is not a valid role for this organization', {
          role_id: roleId,
        });
    }
  }

  /**
   * Record a staff action through the ONE recorder, so a console change carries the same
   * device, network and request context as anything an org's own staff did — these were
   * previously the least legible rows in the log despite being the one class of change
   * nobody in the business made.
   *
   * `_actorUserId` is unused: `recordAudit` resolves the actor from the request (no
   * `authContext` + `req.auth` ⇒ STAFF), which also gets the session id right. It is kept
   * so callers still read as "who did this".
   */
  private record(
    _actorUserId: bigint,
    orgId: bigint,
    memberId: bigint,
    action: AuditAction,
    oldValue: Record<string, unknown> | null,
    newValue: Record<string, unknown> | null,
  ): void {
    recordAudit({
      organizationId: orgId,
      action,
      // Staff acting inside someone else's org is always worth surfacing to that owner,
      // whatever the action — so NOTICE overrides the per-action default.
      severity: AuditSeverity.NOTICE,
      entityType: 'organization_member',
      // `AuditLog.entity_id` is a polymorphic `String?` key (no FK), so the member id
      // is rendered rather than stored as a BigInt.
      entityId: memberId,
      before: oldValue,
      after: newValue,
    });
  }
}

export const membersService = new MembersService();
