import { jest } from '@jest/globals';
import { AuditAction, AuditSeverity } from '@/generated/prisma/client';
import type { AuditRecordInput } from '@/common/audit';
import type { MeRepository } from '@/modules/me/me.repository';
import type { AuthRepository } from '@/modules/auth/auth.repository';
import { changePasswordSchema, changeUsernameSchema, updatePreferencesSchema } from '@/modules/me/me.schema';
import { hashPassword } from '@/common/utils/password';
import { sealSecret } from '@/common/utils/secret-box';
import { generateTotp, generateTotpSecret } from '@/common/utils/totp';
import {
  BadRequestError,
  ConflictError,
  IdentityConflictError,
  NotFoundError,
  UnauthorizedError,
} from '@/common/errors';

/**
 * DB-free unit tests for the self-service /me surface. The service takes its
 * repositories via the constructor (like AuthService/UsersService), so every case
 * runs against tiny fakes — no Prisma, no network. Email uses the `console` provider
 * in tests (env.setup), so the staged-change cases never reach a real inbox.
 *
 * `requestEmailChange` opens its own `withTransaction`, which for a DB-free suite means
 * the REAL `prisma.$transaction` must never run — it would reach for a connection this
 * suite doesn't have. The fake below just invokes the callback directly against a fake
 * `tx` (paired with `MeRepository`'s fake `withDb`, which ignores `tx` and returns
 * itself — see `makeMeRepo`) and drains `afterCommit` callbacks immediately after,
 * mirroring the real function's shape closely enough for a unit test. The ROLLBACK
 * guarantee itself is proven separately, against a real database — see the Phase 3 e2e
 * rollback test, not here.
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

/**
 * `requestEmailChange` no longer swallows a failed send (that was the whole point of
 * putting it in the transaction — see `me.service.ts`), so leaving these real would mean
 * every run of this DB-free suite reaches for the outbox table. Delivery itself is the
 * notify stack's own concern, exercised elsewhere.
 */
const sendEmailChangeVerification = jest.fn(async () => undefined);
const sendEmailChangedNotice = jest.fn(async () => undefined);
jest.unstable_mockModule('@/infra/notify/notify.email', () => ({
  sendEmailChangeVerification,
  sendEmailChangedNotice,
}));

/**
 * Outside a request `recordAudit` writes immediately — to a database this suite doesn't have.
 * Typed, so the audit cases below read back exactly what each service handed it.
 */
const recordAudit = jest.fn<(input: AuditRecordInput) => void>();
jest.unstable_mockModule('@/common/audit', () => {
  const actual = jest.requireActual('@/common/audit') as Record<string, unknown>;
  return { ...actual, recordAudit };
});

const { MeService } = await import('@/modules/me/me.service');
const { MfaService } = await import('@/modules/me/mfa.service');
const { isSensitiveField } = await import('@/common/audit');

const FULL_USER = {
  id: 1n,
  email: 'user@demo.test' as string | null,
  username: null as string | null,
  must_change_password: false,
  name: 'Ada',
  bio: null,
  phone: null,
  avatar_url: null,
  status: 'ACTIVE',
  email_verified_at: null,
  last_login_at: null,
  mfa_enabled: false,
  is_platform_staff: false,
  platform_staff_role: null,
  password_hash: 'HASH',
  pending_email: null,
  pending_email_token_hash: null,
  pending_email_expires_at: null,
};

function makeMeRepo(overrides: Record<string, unknown> = {}) {
  return {
    findPreferences: jest.fn(async () => null),
    upsertPreferences: jest.fn(async (_u: bigint, _o: bigint | null, value: unknown) => ({ value })),
    findUserById: jest.fn(async () => ({ ...FULL_USER })),
    findUserByEmail: jest.fn(async () => null),
    findUserByUsername: jest.fn(async () => null),
    findTakenUsernames: jest.fn(async () => new Set<string>()),
    findByPendingEmailTokenHash: jest.fn(async () => null),
    findSignInOrgId: jest.fn(async () => 5n),
    updateUser: jest.fn(async (id: bigint, data: Record<string, unknown>) => ({ ...FULL_USER, id, ...data })),
    findApiKeyById: jest.fn(async () => null),
    createApiKey: jest.fn(async (input: Record<string, unknown>) => ({
      id: 50n,
      organization_id: input.organizationId,
      user_id: input.userId,
      name: input.name,
      key_prefix: input.keyPrefix,
      key_hash: input.keyHash,
      scopes: input.scopes,
      last_used_at: null,
      last_used_ip: null,
      expires_at: input.expiresAt ?? null,
      revoked_at: null,
      deleted_at: null,
      created_at: new Date(),
    })),
    revokeApiKey: jest.fn(async (id: bigint) => ({ id, revoked_at: new Date(), deleted_at: new Date() })),
    // requestEmailChange() opens its own transaction and rebinds via `this.repo.withDb(tx)`
    // rather than `new MeRepository(tx)`, specifically so a fake repo like this one keeps
    // intercepting the write — see `BaseRepository.withDb`'s docblock.
    withDb: jest.fn(function (this: unknown) {
      return this;
    }),
    ...overrides,
  } as unknown as MeRepository;
}

function makeAuthRepo(overrides: Record<string, unknown> = {}) {
  return {
    setPassword: jest.fn(async () => ({})),
    revokeOthersForUser: jest.fn(async () => ({ count: 2 })),
    revokeAllForUser: jest.fn(async () => ({ count: 3 })),
    ...overrides,
  } as unknown as AuthRepository;
}

// ── Preferences ──────────────────────────────────────────────────────────────

describe('MeService preferences', () => {
  it('mints defaults on first read', async () => {
    const svc = new MeService(makeMeRepo({ findPreferences: jest.fn(async () => null) }), makeAuthRepo());
    const prefs = await svc.getPreferences(1n);
    expect(prefs.theme).toBe('light');
    expect(prefs.density).toBe('comfortable');
    expect(prefs.date_format).toBe('dd/MM/yyyy');
    expect(prefs.landing_route).toBe('/dashboard');
    expect(prefs.timezone).toBeNull();
  });

  it('patches one field and preserves the rest', async () => {
    const repo = makeMeRepo({ findPreferences: jest.fn(async () => ({ value: { theme: 'dark' } })) });
    const prefs = await new MeService(repo, makeAuthRepo()).updatePreferences(1n, 5n, {
      density: 'compact',
    });
    expect(prefs.density).toBe('compact');
    expect(prefs.theme).toBe('dark');
  });

  it.each(['/orders', '/reports', '/settings', 'https://evil.example'])(
    'normalises a stored landing_route of %s (outside the allowlist) back to the default',
    async (stored) => {
      const repo = makeMeRepo({
        findPreferences: jest.fn(async () => ({ value: { landing_route: stored } })),
      });
      const prefs = await new MeService(repo, makeAuthRepo()).getPreferences(1n);
      expect(prefs.landing_route).toBe('/dashboard');
    },
  );

  it('does not echo a stored search_layout — the ⌘K palette has no layouts any more', async () => {
    const repo = makeMeRepo({
      findPreferences: jest.fn(async () => ({ value: { search_layout: 'preview' } })),
    });
    const prefs = await new MeService(repo, makeAuthRepo()).getPreferences(1n);
    expect(prefs).not.toHaveProperty('search_layout');
  });

  it('returns the whole object after a partial patch, preserving untouched fields', async () => {
    const repo = makeMeRepo({ findPreferences: jest.fn(async () => ({ value: { theme: 'light' } })) });
    const prefs = await new MeService(repo, makeAuthRepo()).updatePreferences(1n, 5n, {
      timezone: 'Asia/Vientiane',
    });
    expect(prefs.timezone).toBe('Asia/Vientiane');
    expect(prefs.theme).toBe('light');
    expect(prefs).toHaveProperty('number_locale');
    expect(prefs).toHaveProperty('reduce_motion');
  });

  it('does not write a phantom row on an empty patch', async () => {
    const repo = makeMeRepo({ findPreferences: jest.fn(async () => ({ value: {} })) });
    await new MeService(repo, makeAuthRepo()).updatePreferences(1n, 5n, {});
    expect(repo.upsertPreferences).not.toHaveBeenCalled();
  });
});

describe('updatePreferencesSchema (closed sets)', () => {
  it('rejects an out-of-set date_format', () => {
    expect(updatePreferencesSchema.safeParse({ date_format: 'dd.MM.yy' }).success).toBe(false);
  });

  it('rejects a landing_route outside the allowlist (stored-open-redirect guard)', () => {
    expect(updatePreferencesSchema.safeParse({ landing_route: 'https://evil.example' }).success).toBe(false);
    expect(updatePreferencesSchema.safeParse({ landing_route: '/dashboard' }).success).toBe(true);
  });

  it.each(['/orders', '/reports', '/settings'])('rejects the retired landing_route %s', (route) => {
    expect(updatePreferencesSchema.safeParse({ landing_route: route }).success).toBe(false);
  });

  it('validates timezone against the runtime tz database', () => {
    expect(updatePreferencesSchema.safeParse({ timezone: 'Asia/Vientiane' }).success).toBe(true);
    expect(updatePreferencesSchema.safeParse({ timezone: 'Mars/Phobos' }).success).toBe(false);
  });
});

// ── Profile ──────────────────────────────────────────────────────────────────

describe('MeService.updateProfile', () => {
  it('writes only the named fields', async () => {
    const repo = makeMeRepo();
    await new MeService(repo, makeAuthRepo()).updateProfile(1n, { name: 'Grace' });
    expect(repo.updateUser).toHaveBeenCalledWith(1n, { name: 'Grace' });
  });

  it('stores a cleared field as null, not ""', async () => {
    const repo = makeMeRepo();
    await new MeService(repo, makeAuthRepo()).updateProfile(1n, { bio: '   ' });
    expect(repo.updateUser).toHaveBeenCalledWith(1n, { bio: null });
  });

  it('never projects the password hash or the email-change token', async () => {
    const repo = makeMeRepo({
      updateUser: jest.fn(async () => ({
        ...FULL_USER,
        password_hash: 'SECRET',
        pending_email: 'new@demo.test',
        pending_email_token_hash: 'TOKENHASH',
      })),
    });
    const res = await new MeService(repo, makeAuthRepo()).updateProfile(1n, { name: 'A' });
    expect(res).not.toHaveProperty('password_hash');
    expect(res).not.toHaveProperty('pending_email');
    expect(res).not.toHaveProperty('pending_email_token_hash');
  });
});

// ── Password ─────────────────────────────────────────────────────────────────

describe('MeService.changePassword', () => {
  it('hashes + stores, spares the current session, returns the revoked count', async () => {
    const password_hash = await hashPassword('CurrentPass1');
    const repo = makeMeRepo({ findUserById: jest.fn(async () => ({ ...FULL_USER, password_hash })) });
    const auth = makeAuthRepo();
    const res = await new MeService(repo, auth).changePassword(1n, 5n, 9n, {
      current_password: 'CurrentPass1',
      new_password: 'BrandNewPass2',
      revoke_other_sessions: true,
    });
    expect(auth.setPassword).toHaveBeenCalledTimes(1);
    expect(auth.revokeOthersForUser).toHaveBeenCalledWith(1n, 9n);
    expect(auth.revokeAllForUser).not.toHaveBeenCalled();
    expect(res.revoked_sessions).toBe(2);
  });

  it('rejects a wrong current password with 401 (not 400)', async () => {
    const password_hash = await hashPassword('CurrentPass1');
    const repo = makeMeRepo({ findUserById: jest.fn(async () => ({ ...FULL_USER, password_hash })) });
    await expect(
      new MeService(repo, makeAuthRepo()).changePassword(1n, 5n, 9n, {
        current_password: 'wrong-password',
        new_password: 'BrandNewPass2',
        revoke_other_sessions: true,
      }),
    ).rejects.toBeInstanceOf(UnauthorizedError);
  });

  it('tells an invited-but-never-activated account to use the reset link', async () => {
    const repo = makeMeRepo({ findUserById: jest.fn(async () => ({ ...FULL_USER, password_hash: null })) });
    await expect(
      new MeService(repo, makeAuthRepo()).changePassword(1n, 5n, 9n, {
        current_password: 'anything',
        new_password: 'BrandNewPass2',
        revoke_other_sessions: true,
      }),
    ).rejects.toBeInstanceOf(BadRequestError);
  });

  it('opting out revokes nothing', async () => {
    const password_hash = await hashPassword('CurrentPass1');
    const repo = makeMeRepo({ findUserById: jest.fn(async () => ({ ...FULL_USER, password_hash })) });
    const auth = makeAuthRepo();
    const res = await new MeService(repo, auth).changePassword(1n, 5n, 9n, {
      current_password: 'CurrentPass1',
      new_password: 'BrandNewPass2',
      revoke_other_sessions: false,
    });
    expect(auth.revokeOthersForUser).not.toHaveBeenCalled();
    expect(auth.revokeAllForUser).not.toHaveBeenCalled();
    expect(res.revoked_sessions).toBe(0);
  });

  it('falls back to revoking ALL sessions when the token carries no sid', async () => {
    const password_hash = await hashPassword('CurrentPass1');
    const repo = makeMeRepo({ findUserById: jest.fn(async () => ({ ...FULL_USER, password_hash })) });
    const auth = makeAuthRepo();
    const res = await new MeService(repo, auth).changePassword(1n, 5n, null, {
      current_password: 'CurrentPass1',
      new_password: 'BrandNewPass2',
      revoke_other_sessions: true,
    });
    expect(auth.revokeAllForUser).toHaveBeenCalledWith(1n);
    expect(auth.revokeOthersForUser).not.toHaveBeenCalled();
    expect(res.revoked_sessions).toBe(3);
  });
});

describe('changePasswordSchema', () => {
  it('defaults revoke_other_sessions to true', () => {
    const parsed = changePasswordSchema.parse({ current_password: 'x', new_password: 'BrandNewPass2' });
    expect(parsed.revoke_other_sessions).toBe(true);
  });

  // The first-sign-in gates replace an admin-set password through this route, so the new one
  // gets the same policy as reset and "Set a password now" — not just a length.
  it.each([
    ['12345678', 'no letter'],
    ['abcdefgh', 'no digit'],
    ['Short12', '7 characters'],
    [`${'a'.repeat(128)}1`, '129 characters'],
  ])('rejects %s as new_password (%s)', (new_password) => {
    const parsed = changePasswordSchema.safeParse({ current_password: 'x', new_password });
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues.map((i) => i.path.join('.'))).toEqual(['new_password']);
  });

  it('says which rule an all-digit password breaks', () => {
    const parsed = changePasswordSchema.safeParse({ current_password: 'x', new_password: '12345678' });
    expect(parsed.error?.issues.map((i) => i.message)).toEqual([
      'Password must include at least one letter and one digit',
    ]);
  });

  it('accepts 8 to 128 characters with a letter and a digit', () => {
    for (const new_password of ['abcdefg1', `${'a'.repeat(127)}1`]) {
      expect(changePasswordSchema.safeParse({ current_password: 'x', new_password }).success).toBe(true);
    }
  });

  it('holds only the NEW password to the policy — a pre-policy current password still proves who you are', () => {
    expect(changePasswordSchema.safeParse({ current_password: '1234', new_password: 'BrandNewPass2' }).success).toBe(
      true,
    );
    expect(changePasswordSchema.safeParse({ current_password: '', new_password: 'BrandNewPass2' }).success).toBe(false);
  });
});

// ── Email change (staged) ──────────────────────────────────────────────────────

describe('MeService.requestEmailChange', () => {
  it('stages the change without moving the live identity, storing only a token HASH', async () => {
    const password_hash = await hashPassword('CurrentPass1');
    const repo = makeMeRepo({
      findUserById: jest.fn(async () => ({ ...FULL_USER, email: 'old@demo.test', password_hash })),
      findUserByEmail: jest.fn(async () => null),
    });
    await new MeService(repo, makeAuthRepo()).requestEmailChange(
      1n,
      5n,
      { new_email: 'New@Demo.test', current_password: 'CurrentPass1' },
      null,
    );
    expect(repo.updateUser).toHaveBeenCalledWith(
      1n,
      expect.objectContaining({
        pending_email: 'new@demo.test',
        pending_email_token_hash: expect.stringMatching(/^[0-9a-f]{64}$/),
      }),
    );
    // The live `email` must NOT move at the staging step.
    expect(repo.updateUser).not.toHaveBeenCalledWith(1n, expect.objectContaining({ email: expect.anything() }));
  });

  it('requires the current password (401 on mismatch)', async () => {
    const password_hash = await hashPassword('CurrentPass1');
    const repo = makeMeRepo({ findUserById: jest.fn(async () => ({ ...FULL_USER, password_hash })) });
    await expect(
      new MeService(repo, makeAuthRepo()).requestEmailChange(
        1n,
        5n,
        { new_email: 'new@demo.test', current_password: 'wrong' },
        null,
      ),
    ).rejects.toBeInstanceOf(UnauthorizedError);
  });

  it('refuses an unchanged address', async () => {
    const password_hash = await hashPassword('CurrentPass1');
    const repo = makeMeRepo({
      findUserById: jest.fn(async () => ({ ...FULL_USER, email: 'same@demo.test', password_hash })),
    });
    await expect(
      new MeService(repo, makeAuthRepo()).requestEmailChange(
        1n,
        5n,
        { new_email: 'same@demo.test', current_password: 'CurrentPass1' },
        null,
      ),
    ).rejects.toBeInstanceOf(BadRequestError);
  });

  it('refuses an address already taken', async () => {
    const password_hash = await hashPassword('CurrentPass1');
    const repo = makeMeRepo({
      findUserById: jest.fn(async () => ({ ...FULL_USER, email: 'old@demo.test', password_hash })),
      findUserByEmail: jest.fn(async () => ({ ...FULL_USER, id: 99n })),
    });
    await expect(
      new MeService(repo, makeAuthRepo()).requestEmailChange(
        1n,
        5n,
        { new_email: 'taken@demo.test', current_password: 'CurrentPass1' },
        null,
      ),
    ).rejects.toBeInstanceOf(ConflictError);
  });

  it('ADDS a first email to a username-only account — verify link, and no old inbox to notify', async () => {
    const password_hash = await hashPassword('CurrentPass1');
    const repo = makeMeRepo({
      findUserById: jest.fn(async () => ({ ...FULL_USER, email: null, username: 'noy.test', password_hash })),
    });
    await new MeService(repo, makeAuthRepo()).requestEmailChange(
      1n,
      5n,
      { new_email: 'noy@demo.test', current_password: 'CurrentPass1' },
      null,
    );
    expect(repo.updateUser).toHaveBeenCalledWith(1n, expect.objectContaining({ pending_email: 'noy@demo.test' }));
    expect(sendEmailChangeVerification).toHaveBeenCalledTimes(1);
    expect(sendEmailChangedNotice).not.toHaveBeenCalled();
  });
});

// ── Sign-in details: username, removing the email ─────────────────────────────

describe('MeService.changeUsername', () => {
  async function withPassword(over: Record<string, unknown> = {}, repoOver: Record<string, unknown> = {}) {
    const password_hash = await hashPassword('CurrentPass1');
    const repo = makeMeRepo({
      findUserById: jest.fn(async () => ({ ...FULL_USER, password_hash, ...over })),
      ...repoOver,
    });
    return { repo, svc: new MeService(repo, makeAuthRepo()) };
  }

  it('sets a username after re-checking the password', async () => {
    const { repo, svc } = await withPassword();
    const me = await svc.changeUsername(1n, 5n, { username: 'ada.l', current_password: 'CurrentPass1' });
    expect(repo.updateUser).toHaveBeenCalledWith(1n, { username: 'ada.l' });
    expect(me.username).toBe('ada.l');
  });

  it('requires the current password', async () => {
    const { svc } = await withPassword();
    await expect(svc.changeUsername(1n, 5n, { username: 'ada.l', current_password: 'nope' })).rejects.toBeInstanceOf(
      UnauthorizedError,
    );
  });

  it('409s a username another account holds, offering the first free one near it', async () => {
    const { svc } = await withPassword(
      {},
      {
        findUserByUsername: jest.fn(async () => ({ ...FULL_USER, id: 2n })),
        findTakenUsernames: jest.fn(async () => new Set(['noy2'])),
      },
    );
    const err = await svc
      .changeUsername(1n, 5n, { username: 'noy', current_password: 'CurrentPass1' })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(IdentityConflictError);
    expect((err as IdentityConflictError).details).toEqual({
      field: 'username',
      reason: 'taken',
      suggestion: 'noy3',
    });
  });

  it('removes the username only while an email remains', async () => {
    const withEmail = await withPassword({ username: 'ada.l' });
    await withEmail.svc.changeUsername(1n, 5n, { username: null, current_password: 'CurrentPass1' });
    expect(withEmail.repo.updateUser).toHaveBeenCalledWith(1n, { username: null });

    const noEmail = await withPassword({ username: 'ada.l', email: null });
    await expect(
      noEmail.svc.changeUsername(1n, 5n, { username: null, current_password: 'CurrentPass1' }),
    ).rejects.toBeInstanceOf(BadRequestError);
  });
});

describe('changeUsernameSchema', () => {
  it('normalizes, and reads a blank field as "remove"', () => {
    expect(changeUsernameSchema.parse({ username: ' Ada.L ', current_password: 'x' }).username).toBe('ada.l');
    expect(changeUsernameSchema.parse({ username: '', current_password: 'x' }).username).toBeNull();
  });

  it('requires the key — absent is not the same as remove', () => {
    expect(changeUsernameSchema.safeParse({ current_password: 'x' }).success).toBe(false);
  });

  it('rejects a reserved or malformed username', () => {
    expect(changeUsernameSchema.safeParse({ username: 'admin', current_password: 'x' }).success).toBe(false);
    expect(changeUsernameSchema.safeParse({ username: 'a@b', current_password: 'x' }).success).toBe(false);
  });
});

describe('MeService.removeEmail', () => {
  it('clears the email, its verification, any staged change and any live reset link', async () => {
    const password_hash = await hashPassword('CurrentPass1');
    const repo = makeMeRepo({
      findUserById: jest.fn(async () => ({ ...FULL_USER, username: 'ada.l', password_hash })),
    });
    const me = await new MeService(repo, makeAuthRepo()).removeEmail(1n, 5n, { current_password: 'CurrentPass1' });
    expect(repo.updateUser).toHaveBeenCalledWith(1n, {
      email: null,
      email_verified_at: null,
      pending_email: null,
      pending_email_token_hash: null,
      pending_email_expires_at: null,
      password_reset_token_hash: null,
      password_reset_expires_at: null,
    });
    expect(me.email).toBeNull();
  });

  it('refuses without a username to sign in with afterwards', async () => {
    const password_hash = await hashPassword('CurrentPass1');
    const repo = makeMeRepo({ findUserById: jest.fn(async () => ({ ...FULL_USER, password_hash })) });
    await expect(
      new MeService(repo, makeAuthRepo()).removeEmail(1n, 5n, { current_password: 'CurrentPass1' }),
    ).rejects.toBeInstanceOf(BadRequestError);
    expect(repo.updateUser).not.toHaveBeenCalled();
  });
});

describe('MeService.verifyEmailChange', () => {
  const staged = () => ({
    ...FULL_USER,
    email: 'old@demo.test',
    pending_email: 'new@demo.test',
    pending_email_token_hash: 'h',
    pending_email_expires_at: new Date(Date.now() + 3_600_000),
  });

  it('moves the email and stamps verification on a valid token', async () => {
    const repo = makeMeRepo({
      findByPendingEmailTokenHash: jest.fn(async () => staged()),
      findUserByEmail: jest.fn(async () => null),
    });
    const res = await new MeService(repo, makeAuthRepo()).verifyEmailChange('tok');
    expect(res.email).toBe('new@demo.test');
    expect(repo.updateUser).toHaveBeenCalledWith(
      1n,
      expect.objectContaining({
        email: 'new@demo.test',
        email_verified_at: expect.any(Date),
        pending_email: null,
        pending_email_token_hash: null,
        pending_email_expires_at: null,
      }),
    );
  });

  it('rejects an expired token', async () => {
    const repo = makeMeRepo({
      findByPendingEmailTokenHash: jest.fn(async () => ({
        ...staged(),
        pending_email_expires_at: new Date(Date.now() - 1000),
      })),
    });
    await expect(new MeService(repo, makeAuthRepo()).verifyEmailChange('tok')).rejects.toBeInstanceOf(
      BadRequestError,
    );
  });

  it('rejects an unknown token', async () => {
    const repo = makeMeRepo({ findByPendingEmailTokenHash: jest.fn(async () => null) });
    await expect(new MeService(repo, makeAuthRepo()).verifyEmailChange('tok')).rejects.toBeInstanceOf(
      BadRequestError,
    );
  });

  it('refuses the swap when the address was claimed in between', async () => {
    const repo = makeMeRepo({
      findByPendingEmailTokenHash: jest.fn(async () => staged()),
      findUserByEmail: jest.fn(async () => ({ ...FULL_USER, id: 2n })),
    });
    await expect(new MeService(repo, makeAuthRepo()).verifyEmailChange('tok')).rejects.toBeInstanceOf(
      ConflictError,
    );
  });
});

describe('MeService.cancelEmailChange', () => {
  it('clears the pending columns', async () => {
    const repo = makeMeRepo();
    await new MeService(repo, makeAuthRepo()).cancelEmailChange(1n, 5n);
    expect(repo.updateUser).toHaveBeenCalledWith(1n, {
      pending_email: null,
      pending_email_token_hash: null,
      pending_email_expires_at: null,
    });
  });
});

// ── Sessions ─────────────────────────────────────────────────────────────────

/** A Session row as Prisma returns it, with only the columns the view reads. */
function sessionRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 10n,
    user_id: 1n,
    organization_id: 5n,
    revoked_at: null,
    revoked_reason: null,
    expires_at: new Date(Date.now() + 86_400_000),
    created_at: new Date('2026-07-28T09:00:00.000Z'),
    last_active_at: new Date('2026-07-28T10:00:00.000Z'),
    is_suspicious: false,
    login_method: 'PASSWORD',
    device_info: 'Chrome 141 on macOS 15',
    user_agent: 'Mozilla/5.0',
    device_fingerprint: 'fp',
    browser_name: 'Chrome',
    browser_version: '141',
    os_name: 'macOS',
    os_version: '15',
    engine_name: 'Blink',
    device_type: 'desktop',
    device_model: null,
    ip_address: '203.0.113.9',
    ip_version: 'IPV4',
    network_type: 'PUBLIC',
    country_code: 'LA',
    region: null,
    city: 'Vientiane',
    last_ip_address: '203.0.113.9',
    client_app: 'nafri-portal',
    client_version: '1.4.0',
    client_locale: 'en-US',
    client_tz: 'Asia/Vientiane',
    client_screen: '1920x1080@2x',
    client_info: { platform: 'macOS', cores: 10 },
    ...overrides,
  };
}

describe('MeService.listSessions', () => {
  it('groups the row into device / network / client and labels each one', async () => {
    const auth = makeAuthRepo({ listActiveSessions: jest.fn(async () => [sessionRow()]) });
    const res = await new MeService(makeMeRepo(), auth).listSessions(1n, 10n);

    expect(res).toMatchObject({ total: 1, active_count: 1, current_session_id: 10n });
    const s = res.items[0]!;
    expect(s.is_current).toBe(true);
    expect(s.status).toBe('ACTIVE');
    expect(s.device).toMatchObject({ label: 'Chrome 141 on macOS 15', browser: 'Chrome', os: 'macOS', type: 'desktop' });
    expect(s.network).toMatchObject({ ip_address: '203.0.113.9', label: 'Public internet', location: 'Vientiane, LA' });
    expect(s.client).toMatchObject({ app: 'nafri-portal', app_label: 'Admin portal', timezone: 'Asia/Vientiane' });
  });

  it('still labels a session recorded under the pre-rename client id', async () => {
    const auth = makeAuthRepo({
      listActiveSessions: jest.fn(async () => [sessionRow({ client_app: 'hankha-vendor-portal' })]),
    });
    const res = await new MeService(makeMeRepo(), auth).listSessions(1n, 10n);
    expect(res.items[0]!.client).toMatchObject({ app: 'hankha-vendor-portal', app_label: 'Admin portal' });
  });

  it('puts the caller own session first, however stale it is', async () => {
    const auth = makeAuthRepo({
      listActiveSessions: jest.fn(async () => [sessionRow({ id: 11n }), sessionRow({ id: 10n })]),
    });
    const res = await new MeService(makeMeRepo(), auth).listSessions(1n, 10n);
    expect(res.items.map((s) => s.id)).toEqual([10n, 11n]);
  });

  it('marks nothing current when the token predates the sid claim', async () => {
    const auth = makeAuthRepo({ listActiveSessions: jest.fn(async () => [sessionRow()]) });
    const res = await new MeService(makeMeRepo(), auth).listSessions(1n, null);
    expect(res.items.every((s) => !s.is_current)).toBe(true);
    expect(res.current_session_id).toBeNull();
  });

  it('reads history from the history query and reports REVOKED / EXPIRED honestly', async () => {
    const auth = makeAuthRepo({
      listSessionHistory: jest.fn(async () => [
        sessionRow({ id: 12n, revoked_at: new Date(), revoked_reason: 'USER_OTHERS' }),
        sessionRow({ id: 13n, expires_at: new Date(Date.now() - 1000) }),
      ]),
    });
    const res = await new MeService(makeMeRepo(), auth).listSessions(1n, 10n, { status: 'all' });
    expect(auth.listSessionHistory).toHaveBeenCalled();
    expect(res.items.map((s) => s.status)).toEqual(['REVOKED', 'EXPIRED']);
    expect(res.active_count).toBe(0);
    expect(res.items[0]!.revoked_reason).toBe('USER_OTHERS');
  });

  it('flags a session that is being used from a different address than it signed in from', async () => {
    const auth = makeAuthRepo({
      listActiveSessions: jest.fn(async () => [sessionRow({ last_ip_address: '198.51.100.4' })]),
    });
    const res = await new MeService(makeMeRepo(), auth).listSessions(1n, null);
    expect(res.items[0]!.network).toMatchObject({ ip_changed: true, last_ip_address: '198.51.100.4' });
  });

  it('rebuilds a label for a row stored before the parsed columns existed', async () => {
    const auth = makeAuthRepo({
      listActiveSessions: jest.fn(async () => [sessionRow({ device_info: null, browser_version: null })]),
    });
    const res = await new MeService(makeMeRepo(), auth).listSessions(1n, null);
    expect(res.items[0]!.device.label).toBe('Chrome on macOS 15');
  });

  /** Rows written before this feature hold a raw `::1` and nothing else — they must not
   *  render as "::1 · Unknown network" beside a new row for the very same machine. */
  it('parses and classifies a legacy row that only has a raw user agent and ::1', async () => {
    const legacy = sessionRow({
      device_info: null,
      browser_name: null,
      browser_version: null,
      os_name: null,
      os_version: null,
      engine_name: null,
      device_type: null,
      ip_address: '::1',
      ip_version: null,
      network_type: null,
      last_ip_address: null,
      user_agent:
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36',
    });
    const auth = makeAuthRepo({ listActiveSessions: jest.fn(async () => [legacy]) });
    const s = (await new MeService(makeMeRepo(), auth).listSessions(1n, null)).items[0]!;

    expect(s.device).toMatchObject({ label: 'Chrome 140 on macOS', browser: 'Chrome', type: 'desktop' });
    expect(s.network).toMatchObject({
      ip_address: '127.0.0.1',
      ip_version: 'IPV4',
      type: 'LOOPBACK',
      label: 'This device',
      ip_changed: false,
    });
  });
});

describe('MeService.revokeSession', () => {
  it('signs out one of your own devices, recording that YOU did it', async () => {
    const auth = makeAuthRepo({
      findOwnedSession: jest.fn(async () => sessionRow({ id: 11n })),
      revokeSession: jest.fn(async () => ({})),
    });
    await new MeService(makeMeRepo(), auth).revokeSession(1n, 5n, 11n, 10n);
    expect(auth.revokeSession).toHaveBeenCalledWith(11n, 'USER');
  });

  it('refuses to sign out the session making the request — that is what log out is for', async () => {
    const auth = makeAuthRepo({
      findOwnedSession: jest.fn(async () => sessionRow()),
      revokeSession: jest.fn(async () => ({})),
    });
    await expect(
      new MeService(makeMeRepo(), auth).revokeSession(1n, 5n, 10n, 10n),
    ).rejects.toBeInstanceOf(BadRequestError);
    expect(auth.revokeSession).not.toHaveBeenCalled();
  });

  it('404s on a session that is not yours rather than revealing it exists', async () => {
    const auth = makeAuthRepo({ findOwnedSession: jest.fn(async () => null) });
    await expect(
      new MeService(makeMeRepo(), auth).revokeSession(1n, 5n, 99n, 10n),
    ).rejects.toBeInstanceOf(NotFoundError);
  });
});

// ── Audit trail ──────────────────────────────────────────────────────────────

/**
 * Each change a person makes to how they sign in is recorded as THEM, in the org they are signed
 * in to. `/me` runs `authGuard` alone, so without the explicit actor and org these cases pin, the
 * recorder files the change as a nameless platform-staff action that no org's Activity shows.
 *
 * `recordAudit` is mocked (top of file), so this is what each service HANDS the recorder. How the
 * recorder turns a self-naming actor into a row is `audit-recorder.test.ts`'s business.
 */
describe('self-service audit trail', () => {
  const ORG = 5n;

  /** Who acted and where — the half every row here shares. */
  const SELF = {
    action: AuditAction.UPDATE,
    entityType: 'user',
    entityId: 1n,
    organizationId: ORG,
    actor: { userId: 1n, name: 'Ada', email: 'user@demo.test' },
  };

  /** The one row the case expects, as the service asked for it. */
  function onlyRow(): AuditRecordInput {
    expect(recordAudit).toHaveBeenCalledTimes(1);
    return recordAudit.mock.calls[0]![0];
  }

  /** A service over an account whose password is `CurrentPass1`. */
  async function serviceFor(over: Record<string, unknown> = {}) {
    const user = { ...FULL_USER, password_hash: await hashPassword('CurrentPass1'), ...over };
    const repo = makeMeRepo({
      findUserById: jest.fn(async () => user),
      // The write lands on THIS account, so the row it hands back reads as the account now does.
      updateUser: jest.fn(async (_id: bigint, data: Record<string, unknown>) => ({ ...user, ...data })),
    });
    return new MeService(repo, makeAuthRepo());
  }

  describe('password', () => {
    it('records the change and how many devices it signed out, under no key the redactor blanks', async () => {
      const svc = await serviceFor({ must_change_password: true });
      await svc.changePassword(1n, ORG, 9n, {
        current_password: 'CurrentPass1',
        new_password: 'BrandNewPass2',
        revoke_other_sessions: true,
      });

      const row = onlyRow();
      expect(row).toMatchObject({
        ...SELF,
        severity: AuditSeverity.NOTICE,
        after: { action: 'password_changed', was_required: true, other_sessions_revoked: 2 },
      });
      expect(Object.keys(row.after ?? {}).filter(isSensitiveField)).toEqual([]);
    });

    it('records nothing when the current password is wrong', async () => {
      const svc = await serviceFor();
      await expect(
        svc.changePassword(1n, ORG, 9n, {
          current_password: 'wrong-password',
          new_password: 'BrandNewPass2',
          revoke_other_sessions: true,
        }),
      ).rejects.toBeInstanceOf(UnauthorizedError);
      expect(recordAudit).not.toHaveBeenCalled();
    });
  });

  describe('sign-in details', () => {
    it('records a username change as before/after: the actor as they were, the label as it now reads', async () => {
      const svc = await serviceFor({ name: null, username: 'noy' });
      await svc.changeUsername(1n, ORG, { username: 'noy.k', current_password: 'CurrentPass1' });
      expect(onlyRow()).toMatchObject({
        ...SELF,
        entityLabel: 'noy.k',
        actor: { userId: 1n, name: 'noy', email: 'user@demo.test' },
        before: { username: 'noy' },
        after: { username: 'noy.k' },
      });
    });

    it('records nothing when the username does not change', async () => {
      const svc = await serviceFor({ username: 'ada.l' });
      await svc.changeUsername(1n, ORG, { username: 'ada.l', current_password: 'CurrentPass1' });
      expect(recordAudit).not.toHaveBeenCalled();
    });

    it('records removing the email as before/after', async () => {
      const svc = await serviceFor({ username: 'ada.l' });
      await svc.removeEmail(1n, ORG, { current_password: 'CurrentPass1' });
      expect(onlyRow()).toMatchObject({ ...SELF, before: { email: 'user@demo.test' }, after: { email: null } });
    });

    it('records nothing when the email cannot be removed', async () => {
      const svc = await serviceFor(); // no username to sign in with instead
      await expect(svc.removeEmail(1n, ORG, { current_password: 'CurrentPass1' })).rejects.toBeInstanceOf(
        BadRequestError,
      );
      expect(recordAudit).not.toHaveBeenCalled();
    });

    it('passes a token with no org through as no org — the console trail, not an org feed', async () => {
      const svc = await serviceFor({ username: 'ada.l' });
      await svc.removeEmail(1n, null, { current_password: 'CurrentPass1' });
      expect(onlyRow().organizationId).toBeNull();
    });
  });

  describe('email change', () => {
    const staged = () => ({
      ...FULL_USER,
      email: 'old@demo.test',
      pending_email: 'new@demo.test',
      pending_email_token_hash: 'h',
      pending_email_expires_at: new Date(Date.now() + 3_600_000),
    });

    it('records the address once the change is staged', async () => {
      const svc = await serviceFor();
      const input = { new_email: 'New@Demo.test', current_password: 'CurrentPass1' };
      await svc.requestEmailChange(1n, ORG, input, null);
      expect(onlyRow()).toMatchObject({
        ...SELF,
        after: { action: 'email_change_requested', pending_email: 'new@demo.test' },
      });
    });

    it('records nothing when the mail fails and the staging rolls back', async () => {
      sendEmailChangeVerification.mockRejectedValueOnce(new Error('outbox down'));
      const svc = await serviceFor();
      await expect(
        svc.requestEmailChange(1n, ORG, { new_email: 'new@demo.test', current_password: 'CurrentPass1' }, null),
      ).rejects.toThrow('outbox down');
      expect(recordAudit).not.toHaveBeenCalled();
    });

    it('records the verified change where the person signs in, as the address they acted from', async () => {
      const repo = makeMeRepo({
        findByPendingEmailTokenHash: jest.fn(async () => staged()),
        findSignInOrgId: jest.fn(async () => 8n),
      });
      await new MeService(repo, makeAuthRepo()).verifyEmailChange('tok');
      expect(repo.findSignInOrgId).toHaveBeenCalledWith(1n);
      expect(onlyRow()).toMatchObject({
        ...SELF,
        organizationId: 8n,
        actor: { userId: 1n, name: 'Ada', email: 'old@demo.test' },
        before: { email: 'old@demo.test' },
        after: { action: 'email_change_verified', email: 'new@demo.test', sessions_revoked: 3 },
      });
    });

    it('still completes the change when the org lookup fails — the row just has no org', async () => {
      const repo = makeMeRepo({
        findByPendingEmailTokenHash: jest.fn(async () => staged()),
        findSignInOrgId: jest.fn(async () => {
          throw new Error('db down');
        }),
      });
      await expect(new MeService(repo, makeAuthRepo()).verifyEmailChange('tok')).resolves.toEqual({
        email: 'new@demo.test',
      });
      expect(onlyRow().organizationId).toBeNull();
    });

    it('records abandoning a staged change', async () => {
      const repo = makeMeRepo({
        findUserById: jest.fn(async () => ({ ...FULL_USER, pending_email: 'new@demo.test' })),
      });
      await new MeService(repo, makeAuthRepo()).cancelEmailChange(1n, ORG);
      expect(onlyRow()).toMatchObject({
        ...SELF,
        before: { pending_email: 'new@demo.test' },
        after: { action: 'email_change_cancelled' },
      });
    });

    it('records nothing when there was no staged change to abandon', async () => {
      const svc = await serviceFor(); // FULL_USER carries no pending_email
      await svc.cancelEmailChange(1n, ORG);
      expect(recordAudit).not.toHaveBeenCalled();
    });
  });

  describe('sessions', () => {
    it('records revoking one device', async () => {
      const auth = makeAuthRepo({
        findOwnedSession: jest.fn(async () => sessionRow({ id: 11n })),
        revokeSession: jest.fn(async () => ({})),
      });
      await new MeService(makeMeRepo(), auth).revokeSession(1n, ORG, 11n, 10n);
      expect(onlyRow()).toMatchObject({
        ...SELF,
        after: { action: 'session_revoked', session_id: 11n },
      });
    });

    it('records nothing when the revoke is refused — not yours, or the one you are using', async () => {
      const notOwned = makeAuthRepo({ findOwnedSession: jest.fn(async () => null) });
      await expect(
        new MeService(makeMeRepo(), notOwned).revokeSession(1n, ORG, 99n, 10n),
      ).rejects.toBeInstanceOf(NotFoundError);
      const isCurrent = makeAuthRepo({ findOwnedSession: jest.fn(async () => sessionRow()) });
      await expect(
        new MeService(makeMeRepo(), isCurrent).revokeSession(1n, ORG, 10n, 10n),
      ).rejects.toBeInstanceOf(BadRequestError);
      expect(recordAudit).not.toHaveBeenCalled();
    });

    it('records revoking every other device, honestly scoped to what actually happened', async () => {
      const auth = makeAuthRepo({ revokeOthersForUser: jest.fn(async () => ({ count: 4 })) });
      await new MeService(makeMeRepo(), auth).revokeOtherSessions(1n, ORG, 10n);
      expect(onlyRow()).toMatchObject({
        ...SELF,
        after: { action: 'sessions_revoked', sessions_revoked: 4, scope: 'other_devices' },
      });
    });

    it('scopes it "all_devices" when the token carries no sid to spare', async () => {
      const auth = makeAuthRepo({ revokeAllForUser: jest.fn(async () => ({ count: 3 })) });
      await new MeService(makeMeRepo(), auth).revokeOtherSessions(1n, ORG, null);
      expect(onlyRow()).toMatchObject({
        ...SELF,
        after: { action: 'sessions_revoked', sessions_revoked: 3, scope: 'all_devices' },
      });
    });
  });

  describe('api keys', () => {
    it('records creating a key, never the secret', async () => {
      const svc = await serviceFor();
      const { secret } = await svc.createApiKey(1n, ORG, { name: 'CI deploy', scopes: ['orders.read'] });
      const row = onlyRow();
      expect(row).toMatchObject({
        ...SELF,
        after: { action: 'api_key_created', name: 'CI deploy' },
      });
      expect(JSON.stringify(row.after)).not.toContain(secret);
    });

    it('records revoking a key', async () => {
      const repo = makeMeRepo({
        findApiKeyById: jest.fn(async () => ({
          id: 50n,
          user_id: 1n,
          name: 'CI deploy',
          key_prefix: 'bs_1234ab',
          deleted_at: null,
        })),
      });
      await new MeService(repo, makeAuthRepo()).revokeApiKey(1n, ORG, 50n);
      expect(onlyRow()).toMatchObject({
        ...SELF,
        after: { action: 'api_key_revoked', name: 'CI deploy', key_prefix: 'bs_1234ab' },
      });
    });

    it('records nothing when the key is not yours', async () => {
      const repo = makeMeRepo({ findApiKeyById: jest.fn(async () => null) });
      await expect(
        new MeService(repo, makeAuthRepo()).revokeApiKey(1n, ORG, 50n),
      ).rejects.toBeInstanceOf(NotFoundError);
      expect(recordAudit).not.toHaveBeenCalled();
    });
  });

  describe('two-factor', () => {
    const secret = generateTotpSecret();

    async function mfaFor(over: Record<string, unknown>) {
      const user = {
        ...FULL_USER,
        password_hash: await hashPassword('CurrentPass1'),
        mfa_secret: sealSecret(secret),
        mfa_verified_at: null,
        mfa_last_used_at: null,
        ...over,
      };
      const repo = {
        findUserById: jest.fn(async () => user),
        updateUser: jest.fn(async () => user),
        deleteRecoveryCodes: jest.fn(async () => undefined),
        countUnusedRecoveryCodes: jest.fn(async () => 10),
        replaceRecoveryCodes: jest.fn(async () => undefined),
      };
      return new MfaService(repo as unknown as MeRepository);
    }

    /** Well-formed, and none of the codes the ±1-period window accepts right now. */
    function wrongCode(): string {
      const now = Date.now();
      const live = new Set([-30_000, 0, 30_000].map((skew) => generateTotp(secret, { timestamp: now + skew })));
      return ['000000', '111111', '222222', '333333'].find((code) => !live.has(code))!;
    }

    it('records switching it on', async () => {
      const svc = await mfaFor({ mfa_enabled: false });
      await svc.verify(1n, ORG, generateTotp(secret));
      expect(onlyRow()).toMatchObject({
        ...SELF,
        severity: AuditSeverity.NOTICE,
        before: { mfa_enabled: false },
        after: { mfa_enabled: true },
      });
    });

    it('records nothing for a code confirmed while it is already on, or for a wrong code', async () => {
      await (await mfaFor({ mfa_enabled: true })).verify(1n, ORG, generateTotp(secret));
      await expect((await mfaFor({ mfa_enabled: false })).verify(1n, ORG, wrongCode())).rejects.toBeInstanceOf(
        BadRequestError,
      );
      expect(recordAudit).not.toHaveBeenCalled();
    });

    it('records switching it off as a WARNING — the account just got weaker', async () => {
      const svc = await mfaFor({ mfa_enabled: true });
      await svc.disable(1n, ORG, 'CurrentPass1');
      expect(onlyRow()).toMatchObject({
        ...SELF,
        severity: AuditSeverity.WARNING,
        before: { mfa_enabled: true },
        after: { mfa_enabled: false },
      });
    });

    it('records nothing for a wrong password, or when there was nothing on to switch off', async () => {
      await expect((await mfaFor({ mfa_enabled: true })).disable(1n, ORG, 'wrong')).rejects.toBeInstanceOf(
        UnauthorizedError,
      );
      // A half-finished enrollment being cleared: a secret on file, never switched on.
      await (await mfaFor({ mfa_enabled: false })).disable(1n, ORG, 'CurrentPass1');
      expect(recordAudit).not.toHaveBeenCalled();
    });

    it('records regenerating recovery codes as a count, never the codes themselves', async () => {
      const svc = await mfaFor({ mfa_enabled: true });
      await svc.regenerateRecoveryCodes(1n, ORG, 'CurrentPass1');
      const row = onlyRow();
      expect(row).toMatchObject({
        ...SELF,
        after: { action: 'recovery_codes_regenerated', codes_regenerated: 10 },
      });
      expect(Object.keys(row.after ?? {}).filter(isSensitiveField)).toEqual([]);
    });

    it('records nothing for a wrong password, or when two-factor is not even on', async () => {
      await expect(
        (await mfaFor({ mfa_enabled: true })).regenerateRecoveryCodes(1n, ORG, 'wrong'),
      ).rejects.toBeInstanceOf(UnauthorizedError);
      await expect(
        (await mfaFor({ mfa_enabled: false })).regenerateRecoveryCodes(1n, ORG, 'CurrentPass1'),
      ).rejects.toBeInstanceOf(BadRequestError);
      expect(recordAudit).not.toHaveBeenCalled();
    });
  });
});
