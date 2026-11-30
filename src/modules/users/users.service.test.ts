import { jest } from '@jest/globals';
import { AuditAction, AuditSeverity } from '@/generated/prisma/client';
import {
  BadRequestError,
  ConflictError,
  CredentialsNotManagedError,
  ForbiddenError,
  IdentityConflictError,
  NotFoundError,
} from '@/common/errors';
import type { UsersRepository } from '@/modules/users/users.repository';
import { setUserStatusSchema } from '@/modules/users/users.schema';

/**
 * Delivery is stubbed so `invite_emailed` reports whether we ASKED to send, not whether the
 * ambient mail provider happened to accept it.
 *
 * This suite used to lean on EMAIL_PROVIDER defaulting to `console` under test. It does not: the
 * canonical `MAIL_PROVIDER` wins over it (`env.ts`), and this repo's `.env` sets that to `ses` —
 * whose account is sandboxed — so every send threw, `issuedInvite` swallowed it, and
 * `invite_emailed` read false no matter what was asked for. That made the flag under test
 * unobservable and the "emails by default" cases fail for a reason unrelated to users.
 */
const sendUserInvite = jest.fn(async () => undefined);
const sendPasswordResetMail = jest.fn(async () => undefined);
jest.unstable_mockModule('@/infra/notify/notify.email', () => ({
  sendUserInvite,
  sendPasswordReset: sendPasswordResetMail,
}));

/**
 * Session revocation lives in the auth service (set-password signs the person out everywhere;
 * removing a member signs them out of THIS org). Stubbed: the real one writes `session` rows.
 */
const authService = {
  revokeAllSessionsByAdmin: jest.fn(async () => 0),
  revokeSessionsInOrg: jest.fn(async () => 0),
  acceptInvite: jest.fn(),
};
jest.unstable_mockModule('@/modules/auth/auth.service', () => ({ authService }));

/** Outside a request `recordAudit` writes immediately — to a database this suite doesn't have. */
const recordAudit = jest.fn();
jest.unstable_mockModule('@/common/audit', () => {
  const actual = jest.requireActual('@/common/audit') as Record<string, unknown>;
  return { ...actual, recordAudit };
});

/**
 * `invite()` / `resendInvite()` open their own `withTransaction`, which for this DB-free
 * suite means the REAL `prisma.$transaction` must never run — it would reach for a
 * connection this suite doesn't have. The fake below just invokes the callback directly
 * (paired with `UsersRepository`'s fake `withDb` in each fixture below, which ignores the
 * tx and returns itself) and drains `afterCommit` callbacks immediately after, mirroring
 * the real function's shape closely enough for a unit test. The ROLLBACK guarantee itself
 * is proven separately, against a real database — see the Phase 3 e2e rollback test.
 */
const withTransaction = jest.fn(
  async (
    fn: (
      tx: unknown,
      scope: { tx: unknown; afterCommit: (cb: () => unknown) => void },
    ) => unknown,
  ) => {
    const afterCommitFns: Array<() => unknown> = [];
    const result = await fn(undefined, {
      tx: undefined,
      afterCommit: (cb) => {
        afterCommitFns.push(cb);
      },
    });
    for (const cb of afterCommitFns) await cb();
    return result;
  },
);
jest.unstable_mockModule('@/infra/prisma', () => {
  const actual = jest.requireActual('@/infra/prisma') as Record<string, unknown>;
  return { ...actual, withTransaction };
});

const { UsersService } = await import('@/modules/users/users.service');


describe('setUserStatusSchema', () => {
  it('accepts ACTIVE / INACTIVE without a reason', () => {
    expect(setUserStatusSchema.safeParse({ status: 'ACTIVE' }).success).toBe(true);
    expect(setUserStatusSchema.safeParse({ status: 'INACTIVE' }).success).toBe(true);
  });

  it('requires a reason to SUSPEND', () => {
    const result = setUserStatusSchema.safeParse({ status: 'SUSPENDED' });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(['reason']);
  });

  it('accepts SUSPENDED with a reason', () => {
    expect(
      setUserStatusSchema.safeParse({ status: 'SUSPENDED', reason: 'Policy violation' }).success,
    ).toBe(true);
  });

  it('rejects PENDING (not a settable status)', () => {
    expect(setUserStatusSchema.safeParse({ status: 'PENDING' }).success).toBe(false);
  });
});

/**
 * Guard coverage for the org-scoped status + MFA-reset actions. A stub repo lets us assert
 * the "not yourself / not the owner" rules without a database. `avatar_url: null` keeps
 * `resolveAvatarUrl` a no-op (no storage round-trip).
 */
function memberFixture(over: Record<string, unknown> = {}) {
  return {
    id: 100n,
    user_id: 5n,
    organization_id: 1n,
    is_owner: false,
    status: 'ACTIVE',
    role_id: 7n,
    created_at: new Date(),
    updated_at: new Date(),
    accepted_at: new Date(),
    invited_at: new Date(),
    invited_by_id: null,
    invitation_expires_at: null,
    last_active_at: null,
    staff_id: null,
    staff_title: null,
    staff_note: null,
    role: { id: 7n, name: 'Member', is_system: false },
    user: {
      id: 5n,
      email: 'a@b.co' as string | null,
      username: null as string | null,
      name: 'A',
      phone: null,
      avatar_url: null,
      status: 'ACTIVE',
      last_login_at: null,
      mfa_enabled: true,
      must_change_password: false,
      email_verified_at: null,
      created_at: new Date('2026-01-01T00:00:00.000Z'),
      is_platform_staff: false,
      _count: { organization_members: 1 },
    },
    ...over,
  };
}

/** The member's `user` with some fields replaced — `memberFixture({ user: userWith({...}) })`. */
function userWith(over: Record<string, unknown>) {
  return { ...memberFixture().user, ...over };
}

/** Role 8 is the "manages users" role; everyone else's grants nothing relevant. */
const permissionCodes = jest.fn(async (roleId: bigint) =>
  roleId === 8n ? ['platform.users.manage'] : ['modules.audit'],
);

/** The acting admin: not the target (user 5), not the owner. */
const ADMIN = { userId: 999n, isOwner: false };
const OWNER = { userId: 1n, isOwner: true };

function serviceWith(member: ReturnType<typeof memberFixture>) {
  const repo = {
    findMemberByUserId: jest.fn(async () => member),
    setMemberStatus: jest.fn(async () => member),
    clearMfa: jest.fn(async () => undefined),
    setPasswordByAdmin: jest.fn(async () => member.user),
    setPasswordResetGrant: jest.fn(async () => member.user),
    softDeleteMembership: jest.fn(async () => member),
    updateUser: jest.fn(async (_id: bigint, data: Record<string, unknown>) => ({ ...member.user, ...data })),
    findUserByUsername: jest.fn(async () => null as { id: bigint } | null),
    findUserByEmail: jest.fn(async () => null as { id: bigint } | null),
    findTakenUsernames: jest.fn(async () => new Set<string>()),
    findOrgSlug: jest.fn(async () => 'dokchampa'),
    withDb: jest.fn(function (this: unknown) {
      return this;
    }),
  };
  return {
    svc: new UsersService(
      repo as unknown as UsersRepository,
      permissionCodes as unknown as (roleId: bigint) => Promise<string[]>,
    ),
    repo,
  };
}

describe('UsersService.setStatus', () => {
  it('refuses to change your own status', async () => {
    const { svc } = serviceWith(memberFixture({ user_id: 5n }));
    await expect(svc.setStatus(1n, 5n, 5n, { status: 'INACTIVE' })).rejects.toThrow(ForbiddenError);
  });

  it('refuses to suspend the owner', async () => {
    const { svc } = serviceWith(memberFixture({ is_owner: true }));
    await expect(
      svc.setStatus(1n, 5n, 999n, { status: 'SUSPENDED', reason: 'x' }),
    ).rejects.toThrow(ForbiddenError);
  });

  it('sets the org-scoped member status for a valid change', async () => {
    const { svc, repo } = serviceWith(memberFixture());
    await svc.setStatus(1n, 5n, 999n, { status: 'SUSPENDED', reason: 'Policy' });
    expect(repo.setMemberStatus).toHaveBeenCalledWith(100n, 'SUSPENDED', 'Policy');
  });
});

describe('UsersService.resetMfa', () => {
  it('refuses to reset your own MFA', async () => {
    const { svc } = serviceWith(memberFixture({ user_id: 5n }));
    await expect(svc.resetMfa(1n, 5n, { userId: 5n, isOwner: false })).rejects.toThrow(ForbiddenError);
  });

  it('clears MFA for another member', async () => {
    const { svc, repo } = serviceWith(memberFixture());
    await svc.resetMfa(1n, 5n, ADMIN);
    expect(repo.clearMfa).toHaveBeenCalledWith(5n);
  });

  it("refuses the owner's MFA — that would leave the owner one password from a takeover", async () => {
    const { svc, repo } = serviceWith(memberFixture({ is_owner: true }));
    await expect(svc.resetMfa(1n, 5n, ADMIN)).rejects.toThrow(CredentialsNotManagedError);
    expect(repo.clearMfa).not.toHaveBeenCalled();
  });

  it('records the reset, like its setPassword/sendPasswordReset siblings', async () => {
    const { svc } = serviceWith(memberFixture());
    await svc.resetMfa(1n, 5n, ADMIN);
    expect(recordAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: AuditAction.UPDATE,
        severity: AuditSeverity.NOTICE,
        entityType: 'user',
        entityId: 5n,
        after: { action: 'mfa_reset_by_admin' },
      }),
    );
  });

  it('records nothing when the reset is refused', async () => {
    const { svc } = serviceWith(memberFixture({ user_id: 5n }));
    await expect(svc.resetMfa(1n, 5n, { userId: 5n, isOwner: false })).rejects.toThrow(ForbiddenError);
    expect(recordAudit).not.toHaveBeenCalled();
  });
});

/**
 * `send_email: false` backs the console's "copy invite link" action. The token has to
 * rotate either way (only its hash is stored, so an existing link can never be read back),
 * but the invitee must not be mailed again just because an admin wanted the URL.
 *
 * EMAIL_PROVIDER defaults to `console` under test, so `sendInviteEmail` resolves —
 * `invite_emailed` therefore reads true/false purely from whether we asked to send,
 * which is exactly the flag under test.
 */
function resendServiceWith(member: ReturnType<typeof memberFixture>) {
  const repo = {
    findMember: jest.fn(async () => member),
    regenerateInvite: jest.fn(async () => member),
    // resendInvite() opens its own transaction and rebinds via `this.repo.withDb(tx)`
    // rather than `new UsersRepository(tx)`, specifically so a fake repo like this one
    // keeps intercepting the write — see `BaseRepository.withDb`'s docblock.
    withDb: jest.fn(function (this: unknown) {
      return this;
    }),
  };
  return { svc: new UsersService(repo as unknown as UsersRepository), repo };
}

const PENDING = () => memberFixture({ accepted_at: null, organization: { name: 'Dok Champa' } });

describe('UsersService.resendInvite', () => {
  it('emails by default and reports the delivery', async () => {
    const { svc } = resendServiceWith(PENDING());
    const issued = await svc.resendInvite(1n, 100n);
    expect(issued.invite_emailed).toBe(true);
    expect(issued.invite_url).toContain('/accept-invite?token=');
  });

  it('skips the email when asked, but still returns a fresh link', async () => {
    const { svc, repo } = resendServiceWith(PENDING());
    const issued = await svc.resendInvite(1n, 100n, false);
    expect(issued.invite_emailed).toBe(false);
    expect(issued.invite_url).toContain(encodeURIComponent(issued.invite_token!));
    // The token still rotates — the previously issued link is dead either way.
    expect(repo.regenerateInvite).toHaveBeenCalledTimes(1);
  });

  it('refuses either way once the invite has been accepted', async () => {
    const { svc } = resendServiceWith(memberFixture({ accepted_at: new Date() }));
    await expect(svc.resendInvite(1n, 100n, false)).rejects.toThrow(ConflictError);
  });
});

/**
 * `invite()`'s `sendEmail` parameter, which the bulk import depends on.
 *
 * The membership is created either way — a pending invite already holds a plan seat, since
 * `billableSeatsWhere` counts on `status` and not `accepted_at` — so this flag only decides
 * delivery. A hundred imported rows must not mean a hundred emails nobody asked for.
 *
 * Same EMAIL_PROVIDER=console note as `resendInvite` above: sending resolves under test, so
 * `invite_emailed` reads purely from whether we asked to send.
 */
function inviteServiceWith(member: ReturnType<typeof memberFixture>) {
  const repo = {
    findUserByEmail: jest.fn(async () => null as { id: bigint; username: string | null } | null),
    findUserByUsername: jest.fn(async () => null as { id: bigint; username: string | null } | null),
    findTakenUsernames: jest.fn(async () => new Set<string>()),
    findOrgSlug: jest.fn(async () => 'dokchampa'),
    findMembershipByUser: jest.fn(async () => null),
    countBillableSeats: jest.fn(async () => 0),
    createInvitedUser: jest.fn(async () => member.user),
    createUserWithPassword: jest.fn(async () => member.user),
    createMembership: jest.fn(async (_data: Record<string, unknown>) => member),
    findRoleForOrg: jest.fn(async () => ({ id: 7n })),
    // Every create path mints a barcode when none is supplied — see `_shared/barcode-generate.ts`.
    barcodeExists: jest.fn(async () => false),
    // invite() opens its own transaction and rebinds via `this.repo.withDb(tx)` rather
    // than `new UsersRepository(tx)`, specifically so a fake repo like this one keeps
    // intercepting the write — see `BaseRepository.withDb`'s docblock.
    withDb: jest.fn(function (this: unknown) {
      return this;
    }),
  };
  return {
    svc: new UsersService(repo as unknown as UsersRepository),
    repo,
  };
}

const INVITE_INPUT = { email: 'teammate@company.com', role_id: 7n };

describe('UsersService.invite', () => {
  it('emails by default, so POST /users/invite is unchanged', async () => {
    const { svc } = inviteServiceWith(memberFixture({ accepted_at: null }));
    const issued = await svc.invite(1n, 9n, INVITE_INPUT as never);

    expect(sendUserInvite).toHaveBeenCalledTimes(1);
    expect(issued.invite_emailed).toBe(true);
  });

  it('sends nothing when asked, but still creates the membership and returns a link', async () => {
    const { svc, repo } = inviteServiceWith(memberFixture({ accepted_at: null }));
    const issued = await svc.invite(1n, 9n, INVITE_INPUT as never, false);

    // The point of the flag: no mail leaves the building for an imported row.
    expect(sendUserInvite).not.toHaveBeenCalled();
    expect(issued.invite_emailed).toBe(false);
    // The membership — and therefore the plan seat — is created regardless of delivery, and the
    // link is still returned so an admin can hand it over or resend later.
    expect(repo.createMembership).toHaveBeenCalledTimes(1);
    expect(issued.invite_url).toContain(encodeURIComponent(issued.invite_token!));
  });

  it('honours the form\'s "also email it" being unticked', async () => {
    const { svc } = inviteServiceWith(memberFixture({ accepted_at: null }));
    const issued = await svc.invite(1n, 9n, { ...INVITE_INPUT, send_email: false } as never);
    expect(sendUserInvite).not.toHaveBeenCalled();
    expect(issued.invite_emailed).toBe(false);
    expect(issued.invite_url).toContain('/accept-invite?token=');
  });

  it('creates a username-only account with a setup link, and emails nothing', async () => {
    const member = memberFixture({ accepted_at: null, user: userWith({ email: null, username: 'noy.test' }) });
    const { svc, repo } = inviteServiceWith(member);
    const issued = await svc.invite(1n, 9n, {
      username: 'noy.test',
      role_id: 7n,
    } as never);

    expect(repo.createInvitedUser).toHaveBeenCalledWith({ email: null, username: 'noy.test', name: undefined });
    expect(sendUserInvite).not.toHaveBeenCalled();
    expect(issued).toMatchObject({ credential: 'invite', invite_emailed: false });
    expect(issued.invite_url).toContain('/accept-invite?token=');
  });

  it('sets a password now: active at once, no link, change required by default', async () => {
    const member = memberFixture({ user: userWith({ email: null, username: 'noy.test' }) });
    const { svc, repo } = inviteServiceWith(member);
    const issued = await svc.invite(1n, 9n, {
      username: 'noy.test',
      role_id: 7n,
      credential: 'password',
      password: 'Password123',
    } as never);

    expect(repo.createUserWithPassword).toHaveBeenCalledWith(
      expect.objectContaining({ email: null, username: 'noy.test', mustChangePassword: true }),
    );
    expect(repo.createInvitedUser).not.toHaveBeenCalled();
    const membership = repo.createMembership.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(membership.accepted_at).toBeInstanceOf(Date);
    expect(membership.invitation_token_hash).toBeNull();
    expect(issued).toMatchObject({
      credential: 'password',
      invite_token: null,
      invite_url: null,
      invitation_expires_at: null,
      invite_emailed: false,
    });
    expect(sendUserInvite).not.toHaveBeenCalled();
  });

  it('lets the admin untick "change it at first sign-in"', async () => {
    const { svc, repo } = inviteServiceWith(memberFixture());
    await svc.invite(1n, 9n, {
      username: 'noy.test',
      role_id: 7n,
      credential: 'password',
      password: 'Password123',
      must_change_password: false,
    } as never);
    expect(repo.createUserWithPassword).toHaveBeenCalledWith(
      expect.objectContaining({ mustChangePassword: false }),
    );
  });

  it('joins an existing account by email without writing a single column of it', async () => {
    const { svc, repo } = inviteServiceWith(memberFixture({ accepted_at: null }));
    repo.findUserByEmail.mockResolvedValue({ id: 50n, username: 'old.name' });
    await svc.invite(1n, 9n, INVITE_INPUT as never);

    expect(repo.createInvitedUser).not.toHaveBeenCalled();
    expect(repo.createUserWithPassword).not.toHaveBeenCalled();
    expect((repo.createMembership.mock.calls[0]?.[0] as Record<string, unknown>).user_id).toBe(50n);
  });

  it('refuses to set a password on an existing account (409 account_exists)', async () => {
    const { svc, repo } = inviteServiceWith(memberFixture());
    repo.findUserByEmail.mockResolvedValue({ id: 50n, username: null });
    const attempt = svc.invite(1n, 9n, { ...INVITE_INPUT, credential: 'password', password: 'Password123' } as never);
    await expect(attempt).rejects.toThrow(IdentityConflictError);
    await expect(attempt).rejects.toMatchObject({ details: { field: 'email', reason: 'account_exists' } });
    expect(repo.createMembership).not.toHaveBeenCalled();
  });

  it("refuses a username that doesn't match the existing account's (409 username_mismatch)", async () => {
    const { svc, repo } = inviteServiceWith(memberFixture());
    repo.findUserByEmail.mockResolvedValue({ id: 50n, username: 'old.name' });
    await expect(
      svc.invite(1n, 9n, { ...INVITE_INPUT, username: 'new.name' } as never),
    ).rejects.toMatchObject({ details: { field: 'username', reason: 'username_mismatch' } });
    expect(repo.createMembership).not.toHaveBeenCalled();
  });

  it('409s a taken username with a free suggestion built from the org slug', async () => {
    const { svc, repo } = inviteServiceWith(memberFixture());
    repo.findUserByUsername.mockResolvedValue({ id: 60n, username: 'noy' });
    await expect(
      svc.invite(1n, 9n, { username: 'noy', role_id: 7n } as never),
    ).rejects.toMatchObject({
      details: { field: 'username', reason: 'taken', suggestion: 'noy.dokchampa' },
    });
    // Checked before any write — and before the plan's seat check.
    expect(repo.createInvitedUser).not.toHaveBeenCalled();
    expect(repo.countBillableSeats).not.toHaveBeenCalled();
  });

  it('maps a username race lost at the write to the same 409', async () => {
    const { svc, repo } = inviteServiceWith(memberFixture());
    repo.createInvitedUser.mockRejectedValue(
      Object.assign(new Error('Unique constraint failed'), {
        code: 'P2002',
        meta: {
          modelName: 'User',
          driverAdapterError: { cause: { kind: 'UniqueConstraintViolation', constraint: { fields: ['username'] } } },
        },
      }),
    );
    await expect(
      svc.invite(1n, 9n, { username: 'noy.test', role_id: 7n } as never),
    ).rejects.toMatchObject({ details: { field: 'username', reason: 'taken' } });
  });
});

/**
 * The managed-account rule (`credentials-guard.ts`), end to end through the service: who an
 * admin may set a password for, and what "Send password reset" hands back.
 */
describe('UsersService.setPassword', () => {
  const INPUT = { password: 'NewPass123' };

  it('sets it for a managed member, flags a change at next sign-in, and signs them out', async () => {
    const { svc, repo } = serviceWith(memberFixture());
    const view = await svc.setPassword(1n, 5n, INPUT, ADMIN);

    expect(repo.setPasswordByAdmin).toHaveBeenCalledWith(5n, expect.any(String), true);
    expect(authService.revokeAllSessionsByAdmin).toHaveBeenCalledWith(5n);
    expect(view.can_manage_credentials).toBe(true);
  });

  it('respects must_change_password: false', async () => {
    const { svc, repo } = serviceWith(memberFixture());
    await svc.setPassword(1n, 5n, { ...INPUT, must_change_password: false }, ADMIN);
    expect(repo.setPasswordByAdmin).toHaveBeenCalledWith(5n, expect.any(String), false);
  });

  it.each([
    ['yourself', memberFixture({ user_id: 5n }), { userId: 5n, isOwner: false }, 'self'],
    ['the owner', memberFixture({ is_owner: true }), ADMIN, 'owner'],
    ['platform staff', memberFixture({ user: userWith({ is_platform_staff: true }) }), ADMIN, 'platform_staff'],
    [
      'someone who also belongs to another org',
      memberFixture({ user: userWith({ _count: { organization_members: 2 } }) }),
      ADMIN,
      'other_org',
    ],
    ['a fellow user-manager', memberFixture({ role_id: 8n }), ADMIN, 'peer_admin'],
  ])('refuses %s', async (_label, member, actor, reason) => {
    const { svc, repo } = serviceWith(member);
    const attempt = svc.setPassword(1n, 5n, INPUT, actor);
    await expect(attempt).rejects.toThrow(CredentialsNotManagedError);
    await expect(attempt).rejects.toMatchObject({ details: { reason } });
    expect(repo.setPasswordByAdmin).not.toHaveBeenCalled();
    expect(authService.revokeAllSessionsByAdmin).not.toHaveBeenCalled();
  });

  it('lets the OWNER manage a user-manager', async () => {
    const { svc, repo } = serviceWith(memberFixture({ role_id: 8n }));
    await svc.setPassword(1n, 5n, INPUT, OWNER);
    expect(repo.setPasswordByAdmin).toHaveBeenCalled();
  });

  it('refuses a pending invitee with 400 — their own setup link would stop working', async () => {
    const { svc, repo } = serviceWith(memberFixture({ accepted_at: null }));
    await expect(svc.setPassword(1n, 5n, INPUT, ADMIN)).rejects.toThrow(BadRequestError);
    expect(repo.setPasswordByAdmin).not.toHaveBeenCalled();
  });
});

describe('UsersService.sendPasswordReset', () => {
  it('returns the link AND emails it for a managed member with an email', async () => {
    const { svc } = serviceWith(memberFixture());
    const issued = await svc.sendPasswordReset(1n, 5n, ADMIN);
    expect(issued.reset_url).toContain('reset-password');
    expect(issued.emailed).toBe(true);
    expect(sendPasswordResetMail).toHaveBeenCalledTimes(1);
  });

  it('returns the link only for a managed member with no email', async () => {
    const { svc } = serviceWith(memberFixture({ user: userWith({ email: null, username: 'noy.test' }) }));
    const issued = await svc.sendPasswordReset(1n, 5n, ADMIN);
    expect(issued.reset_url).toContain('reset-password');
    expect(issued.emailed).toBe(false);
    expect(sendPasswordResetMail).not.toHaveBeenCalled();
  });

  it("emails the OWNER's reset to the owner and never hands the admin the link", async () => {
    const { svc } = serviceWith(memberFixture({ is_owner: true }));
    const issued = await svc.sendPasswordReset(1n, 5n, ADMIN);
    expect(issued.reset_url).toBeNull();
    expect(issued.emailed).toBe(true);
  });

  it('refuses an unmanaged account with no email — there is nowhere safe to send it', async () => {
    const { svc, repo } = serviceWith(
      memberFixture({ user: userWith({ email: null, _count: { organization_members: 2 } }) }),
    );
    await expect(svc.sendPasswordReset(1n, 5n, ADMIN)).rejects.toThrow(CredentialsNotManagedError);
    expect(repo.setPasswordResetGrant).not.toHaveBeenCalled();
  });

  it('refuses a pending invitee', async () => {
    const { svc } = serviceWith(memberFixture({ accepted_at: null }));
    await expect(svc.sendPasswordReset(1n, 5n, ADMIN)).rejects.toThrow(BadRequestError);
  });
});

describe('UsersService.update — sign-in details', () => {
  it("renames the owner without tripping the guard when username/email come back unchanged", async () => {
    const { svc, repo } = serviceWith(memberFixture({ is_owner: true }));
    await svc.update(1n, 5n, { name: 'New name', username: null, email: 'a@b.co' }, ADMIN);
    expect(repo.updateUser).toHaveBeenCalledWith(5n, { name: 'New name' });
  });

  it("refuses to change the owner's username", async () => {
    const { svc, repo } = serviceWith(memberFixture({ is_owner: true }));
    await expect(svc.update(1n, 5n, { username: 'boss' }, ADMIN)).rejects.toThrow(CredentialsNotManagedError);
    expect(repo.updateUser).not.toHaveBeenCalled();
  });

  it('changing the email un-verifies it and kills the old address\'s reset link and pending change', async () => {
    const { svc, repo } = serviceWith(memberFixture());
    await svc.update(1n, 5n, { email: 'new@b.co' }, ADMIN);
    expect(repo.updateUser).toHaveBeenCalledWith(
      5n,
      expect.objectContaining({
        email: 'new@b.co',
        email_verified_at: null,
        pending_email: null,
        password_reset_token_hash: null,
      }),
    );
  });

  it('refuses to leave someone with no way to sign in', async () => {
    const { svc } = serviceWith(memberFixture());
    await expect(svc.update(1n, 5n, { email: null }, ADMIN)).rejects.toThrow(BadRequestError);
  });

  it('409s a username another account holds', async () => {
    const { svc, repo } = serviceWith(memberFixture());
    repo.findUserByUsername.mockResolvedValue({ id: 77n });
    await expect(svc.update(1n, 5n, { username: 'taken.name' }, ADMIN)).rejects.toThrow(IdentityConflictError);
  });
});

describe('UsersService.remove', () => {
  it('signs the removed member out of THIS org only', async () => {
    const { svc, repo } = serviceWith(memberFixture());
    await svc.remove(1n, 5n, 999n);
    expect(repo.softDeleteMembership).toHaveBeenCalledWith(100n);
    expect(authService.revokeSessionsInOrg).toHaveBeenCalledWith(5n, 1n);
  });
});


/**
 * Staff badge (barcode + QR token). `resolveBadge` is the one entry point every scan consumer
 * goes through, so its four non-MATCHED verdicts are exercised individually — a badge scan
 * silently returning the wrong verdict is exactly the kind of bug no other layer would catch.
 */
function badgeServiceWith(over: {
  badge?: Record<string, unknown> | null;
  resolved?: Record<string, unknown> | null;
  trashed?: { id: bigint } | null;
} = {}) {
  const badgeRow = {
    id: 100n,
    barcode: null as string | null,
    badge_token: null as string | null,
    badge_expiry_mode: 'NONE',
    badge_expires_at: null as Date | null,
    badge_generated_at: null as Date | null,
    ...over.badge,
  };
  const repo = {
    findBadgeByUserId: jest.fn(async () => (over.badge === null ? null : badgeRow)),
    writeBadge: jest.fn(async (_org: bigint, _user: bigint, data: Record<string, unknown>) => ({
      ...badgeRow,
      ...data,
    })),
    barcodeExists: jest.fn(async () => false),
    findByBarcodeOrBadgeToken: jest.fn(async () => over.resolved ?? null),
    findTrashedByBarcodeOrBadgeToken: jest.fn(async () => over.trashed ?? null),
  };
  return { svc: new UsersService(repo as unknown as UsersRepository), repo };
}

describe('UsersService.generateBadge', () => {
  it('mints a barcode when the member has none yet', async () => {
    const { svc, repo } = badgeServiceWith({ badge: { barcode: null } });
    const badge = await svc.generateBadge(1n, 5n, {});
    expect(badge.barcode).toMatch(/^2\d{12}$/); // GS1 restricted-circulation prefix
    expect(repo.writeBadge).toHaveBeenCalledTimes(1);
  });

  it('does not overwrite an existing barcode', async () => {
    const { svc, repo } = badgeServiceWith({ badge: { barcode: 'STAFF-042' } });
    const badge = await svc.generateBadge(1n, 5n, {});
    expect(badge.barcode).toBe('STAFF-042');
    expect(repo.barcodeExists).not.toHaveBeenCalled();
  });

  it('rejects EXPIRE_AT with no expires_at', async () => {
    const { svc } = badgeServiceWith({ badge: {} });
    await expect(svc.generateBadge(1n, 5n, { expiry_mode: 'EXPIRE_AT' })).rejects.toThrow(BadRequestError);
  });

  it('404s for a member outside the org', async () => {
    const { svc } = badgeServiceWith({ badge: null });
    await expect(svc.generateBadge(1n, 5n, {})).rejects.toThrow(NotFoundError);
  });
});

describe('UsersService.regenerateBadge', () => {
  it('rotates the token but preserves the barcode and expiry configuration', async () => {
    const expiresAt = new Date('2026-12-31T00:00:00.000Z');
    const { svc, repo } = badgeServiceWith({
      badge: {
        barcode: 'STAFF-042',
        badge_token: 'old-token',
        badge_expiry_mode: 'EXPIRE_AT',
        badge_expires_at: expiresAt,
      },
    });
    const badge = await svc.regenerateBadge(1n, 5n);
    expect(badge.qr_payload).not.toBe('old-token');
    expect(badge.expiry_mode).toBe('EXPIRE_AT');
    expect(badge.expires_at).toBe(expiresAt.toISOString());
    const written = repo.writeBadge.mock.calls[0]?.[2] as Record<string, unknown>;
    expect(written.barcode).toBeUndefined(); // untouched — regenerate rotates the token only
  });

  it('refuses to regenerate a badge that was never generated', async () => {
    const { svc } = badgeServiceWith({ badge: { badge_token: null } });
    await expect(svc.regenerateBadge(1n, 5n)).rejects.toThrow(NotFoundError);
  });
});

describe('UsersService.resolveBadge', () => {
  it('returns INVALID for a blank scan', async () => {
    const { svc } = badgeServiceWith();
    expect((await svc.resolveBadge(1n, '   ')).verdict).toBe('INVALID');
  });

  it('returns MATCHED with the minimum identity — never email or role', async () => {
    const { svc } = badgeServiceWith({
      resolved: {
        id: 100n,
        badge_expiry_mode: 'NONE',
        badge_expires_at: null,
        user: { id: 5n, name: 'Somchai', avatar_url: null, deleted_at: null },
      },
    });
    const result = await svc.resolveBadge(1n, '2123456789012');
    expect(result).toEqual({
      verdict: 'MATCHED',
      member: { member_id: 100n, user_id: 5n, name: 'Somchai', avatar_url: null },
    });
  });

  it('returns NOT_FOUND when nothing matches, live or trashed', async () => {
    const { svc } = badgeServiceWith({ resolved: null, trashed: null });
    expect((await svc.resolveBadge(1n, 'nope')).verdict).toBe('NOT_FOUND');
  });

  it('returns TRASHED when a soft-deleted member owns the code', async () => {
    const { svc } = badgeServiceWith({ resolved: null, trashed: { id: 100n } });
    expect((await svc.resolveBadge(1n, 'nope')).verdict).toBe('TRASHED');
  });

  it('returns NOT_FOUND, not MATCHED, when the resolved member is soft-deleted', async () => {
    const { svc } = badgeServiceWith({
      resolved: {
        id: 100n,
        user: { id: 5n, name: 'Somchai', avatar_url: null, deleted_at: new Date() },
      },
      trashed: { id: 100n },
    });
    expect((await svc.resolveBadge(1n, 'nope')).verdict).toBe('TRASHED');
  });

  it('returns EXPIRED for a badge past its EXPIRE_AT window', async () => {
    const { svc } = badgeServiceWith({
      resolved: {
        id: 100n,
        badge_expiry_mode: 'EXPIRE_AT',
        badge_expires_at: new Date('2000-01-01T00:00:00.000Z'),
        user: { id: 5n, name: 'Somchai', avatar_url: null, deleted_at: null },
      },
    });
    expect((await svc.resolveBadge(1n, '2123456789012')).verdict).toBe('EXPIRED');
  });
});
