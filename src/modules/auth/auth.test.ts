import { jest } from '@jest/globals';
import type { Request } from 'express';
import { AuditAction, AuditSeverity } from '@/generated/prisma/client';
import type { AuditRecordInput } from '@/common/audit';
import { requestMeta } from '@/common/utils/request-meta';
import type { AuthRepository } from '@/modules/auth/auth.repository';
import { hashOpaqueToken } from '@/access';
import { hashPassword, verifyPassword } from '@/common/utils/password';
import {
  refreshTokenTtlSec,
  signRefreshToken,
  verifyAccessToken,
  verifyMfaChallengeToken,
  verifyRefreshToken,
} from '@/common/utils/token';
import { env } from '@/config/env';
import {
  BadRequestError,
  ForbiddenError,
  UnauthorizedError,
} from '@/common/errors';

/**
 * `forgotPassword` opens its own `withTransaction`, which for this DB-free suite means
 * the REAL `prisma.$transaction` must never run — it would reach for a connection this
 * suite doesn't have. The fake below just invokes the callback directly (paired with
 * `AuthRepository`'s fake `withDb` in `makeRepo`, which ignores the tx and returns
 * itself) and drains `afterCommit` callbacks immediately after, mirroring the real
 * function's shape closely enough for a unit test. The ROLLBACK guarantee itself is
 * proven separately, against a real database — see the Phase 3 e2e rollback test.
 *
 * `forgotPassword` also no longer swallows a failed send (that was the point of putting
 * it in the transaction), so `notify.email` is mocked too — otherwise every run of this
 * suite would reach for the outbox table. Delivery is the notify stack's own concern,
 * exercised elsewhere.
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
jest.unstable_mockModule('@/infra/notify/notify.email', () => ({
  // `auth.service.ts` itself only calls `sendPasswordReset`, but the mock replaces the
  // whole module for every importer in the graph — the rest are here so a transitive
  // import (e.g. through a service `auth.service.ts` composes with) doesn't die with
  // "does not provide an export named ...".
  sendUserInvite: jest.fn(async () => undefined),
  sendPasswordReset: jest.fn(async () => undefined),
  sendEmailChangeVerification: jest.fn(async () => undefined),
  sendEmailChangedNotice: jest.fn(async () => undefined),
  sendGeneric: jest.fn(async () => undefined),
  sendTemplated: jest.fn(async () => undefined),
}));

/**
 * Outside a request `recordAudit` writes immediately — to a database this suite doesn't have.
 * Mocked, which also lets the `logoutAll` cases below read what the service hands it.
 */
const recordAudit = jest.fn<(input: AuditRecordInput) => void>();
jest.unstable_mockModule('@/common/audit', () => {
  const actual = jest.requireActual('@/common/audit') as Record<string, unknown>;
  return { ...actual, recordAudit };
});

const { AuthService } = await import('@/modules/auth/auth.service');

/** What the controller would hand the service — built by the real meta assembler. */
const meta = requestMeta({
  ip: '127.0.0.1',
  headers: {},
  get: (name: string) => (name.toLowerCase() === 'user-agent' ? 'jest' : undefined),
} as unknown as Request);

/**
 * Minimal fake AuthRepository — only the methods `login` (and `forgotPassword`, via
 * `withDb`) touch. `forgotPassword` opens its own transaction and rebinds via
 * `this.repo.withDb(tx)` rather than `new AuthRepository(tx)` specifically so a fake
 * like this one keeps working — see `BaseRepository.withDb`'s docblock. Returning `this`
 * keeps every call landing back on the same fake, so overrides above still apply.
 */
function makeRepo(overrides: Record<string, unknown> = {}) {
  return {
    createSession: jest.fn(async () => ({ id: 3n })),
    bindSessionToken: jest.fn(async () => ({})),
    touchLastLogin: jest.fn(async () => ({})),
    withDb: jest.fn(function (this: unknown) {
      return this;
    }),
    ...overrides,
  } as unknown as AuthRepository;
}

describe('AuthService.login', () => {
  it('issues tokens for valid credentials and embeds the active org_id', async () => {
    const password_hash = await hashPassword('Password123');
    const repo = makeRepo({
      findUserBySignInId: jest.fn(async () => ({
        id: 1n,
        password_hash,
        status: 'ACTIVE',
        organization_members: [{ organization_id: 2n, accepted_at: new Date() }],
      })),
    });

    const result = await new AuthService(repo).login({ identifier: 'owner@demo.test', password: 'Password123' }, meta);

    expect(result.mfaRequired).toBe(false);
    if (result.mfaRequired) throw new Error('expected tokens, got an MFA challenge');
    expect(result.tokens.refreshToken).toBeTruthy();
    expect(result.tokens.expiresIn).toBe(900);
    const decoded = verifyAccessToken(result.tokens.accessToken);
    expect(decoded.sub).toBe(1n);
    expect(decoded.org_id).toBe(2n);
    expect(repo.createSession).toHaveBeenCalledTimes(1);
    expect(repo.touchLastLogin).toHaveBeenCalledWith(1n);
  });

  it('returns a scoped MFA challenge (and no session) when 2FA is enabled', async () => {
    const password_hash = await hashPassword('Password123');
    const repo = makeRepo({
      findUserBySignInId: jest.fn(async () => ({
        id: 1n,
        password_hash,
        status: 'ACTIVE',
        mfa_enabled: true,
        organization_members: [{ organization_id: 2n, accepted_at: new Date() }],
      })),
    });

    const result = await new AuthService(repo).login({ identifier: 'owner@demo.test', password: 'Password123' }, meta);

    expect(result.mfaRequired).toBe(true);
    if (!result.mfaRequired) throw new Error('expected an MFA challenge');
    const challenge = verifyMfaChallengeToken(result.challenge.mfaToken);
    expect(challenge.sub).toBe(1n);
    expect(challenge.org_id).toBe(2n);
    expect(challenge.scope).toBe('user');
    // The password step alone must not mint a session.
    expect(repo.createSession).not.toHaveBeenCalled();
    expect(repo.touchLastLogin).not.toHaveBeenCalled();
  });

  it('logs in with a mixed-case email, looking up the lowercase-normalized address', async () => {
    const password_hash = await hashPassword('Password123');
    const repo = makeRepo({
      findUserBySignInId: jest.fn(async () => ({
        id: 1n,
        password_hash,
        status: 'ACTIVE',
        organization_members: [{ organization_id: 2n, accepted_at: new Date() }],
      })),
    });

    const result = await new AuthService(repo).login(
      { identifier: 'Sonephetmnlv@Gmail.com', password: 'Password123' },
      meta,
    );

    expect(repo.findUserBySignInId).toHaveBeenCalledWith('sonephetmnlv@gmail.com');
    expect(result.mfaRequired).toBe(false);
  });

  it('rejects an invalid password with 401', async () => {
    const password_hash = await hashPassword('Password123');
    const repo = makeRepo({
      findUserBySignInId: jest.fn(async () => ({ id: 1n, password_hash, status: 'ACTIVE', organization_members: [] })),
    });
    await expect(new AuthService(repo).login({ identifier: 'x@y.z', password: 'wrongpass1' }, meta)).rejects.toBeInstanceOf(
      UnauthorizedError,
    );
  });

  it('rejects an unknown email with 401 (same message — no enumeration)', async () => {
    const repo = makeRepo({ findUserBySignInId: jest.fn(async () => null) });
    await expect(new AuthService(repo).login({ identifier: 'x@y.z', password: 'Password123' }, meta)).rejects.toBeInstanceOf(
      UnauthorizedError,
    );
  });

  it('forbids an inactive user with 403', async () => {
    const password_hash = await hashPassword('Password123');
    const repo = makeRepo({
      findUserBySignInId: jest.fn(async () => ({ id: 1n, password_hash, status: 'INACTIVE', organization_members: [] })),
    });
    await expect(new AuthService(repo).login({ identifier: 'x@y.z', password: 'Password123' }, meta)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
  });

  it('logs in with a username, looking it up lowercased', async () => {
    const password_hash = await hashPassword('Password123');
    const repo = makeRepo({
      findUserBySignInId: jest.fn(async () => ({
        id: 7n,
        username: 'noy.test',
        email: null,
        password_hash,
        status: 'ACTIVE',
        organization_members: [{ organization_id: 2n, accepted_at: new Date() }],
      })),
    });

    const result = await new AuthService(repo).login({ identifier: ' Noy.Test ', password: 'Password123' }, meta);

    expect(repo.findUserBySignInId).toHaveBeenCalledWith('noy.test');
    expect(result.mfaRequired).toBe(false);
  });

  it('refuses an account with no password yet exactly like a wrong password', async () => {
    const repo = makeRepo({
      findUserBySignInId: jest.fn(async () => ({
        id: 1n,
        password_hash: null,
        status: 'ACTIVE',
        organization_members: [],
      })),
    });
    await expect(
      new AuthService(repo).login({ identifier: 'invited.only', password: 'Password123' }, meta),
    ).rejects.toThrow('Invalid username/email or password');
  });
});

/**
 * The reset grant is a DB row, not a JWT, precisely so it can be revoked — these pin the
 * revocation semantics. The replay case is the regression guard: before this, the same
 * link could set a new password an unlimited number of times until it expired.
 */
describe('AuthService.resetPassword', () => {
  const TOKEN = 'reset-token-abc';
  const HASH = hashOpaqueToken(TOKEN);
  const future = () => new Date(Date.now() + 60_000);

  /** A live grant on an ordinary active account. */
  function liveGrant(overrides: Record<string, unknown> = {}) {
    return {
      id: 1n,
      status: 'ACTIVE',
      deleted_at: null,
      password_reset_token_hash: HASH,
      password_reset_expires_at: future(),
      ...overrides,
    };
  }

  function resetRepo(overrides: Record<string, unknown> = {}) {
    return makeRepo({
      findByPasswordResetTokenHash: jest.fn(async () => liveGrant()),
      consumePasswordReset: jest.fn(async () => ({ count: 1 })),
      revokeAllForUser: jest.fn(async () => ({ count: 2 })),
      ...overrides,
    });
  }

  it('sets the password, burns the grant and revokes every session', async () => {
    const repo = resetRepo();
    await new AuthService(repo).resetPassword({ token: TOKEN, new_password: 'NewPass123' });

    expect(repo.findByPasswordResetTokenHash).toHaveBeenCalledWith(HASH);
    const [userId, hash, passwordHash] = jest.mocked(repo.consumePasswordReset).mock.calls[0] as [
      bigint,
      string,
      string,
    ];
    expect(userId).toBe(1n);
    // The CAS is keyed on the same hash we looked up — that is what burns it exactly once.
    expect(hash).toBe(HASH);
    expect(await verifyPassword('NewPass123', passwordHash)).toBe(true);
    // Reason is recorded so the sign-in history can say WHY the devices were dropped.
    expect(repo.revokeAllForUser).toHaveBeenCalledWith(1n, 'PASSWORD_CHANGE');
  });

  it('REGRESSION: rejects a replay of an already-used link', async () => {
    // Stateful fake: consuming the grant nulls the hash, so the second lookup misses.
    let consumed = false;
    const repo = resetRepo({
      findByPasswordResetTokenHash: jest.fn(async () => (consumed ? null : liveGrant())),
      consumePasswordReset: jest.fn(async () => {
        consumed = true;
        return { count: 1 };
      }),
    });
    const service = new AuthService(repo);

    await service.resetPassword({ token: TOKEN, new_password: 'NewPass123' });
    await expect(service.resetPassword({ token: TOKEN, new_password: 'Sneaky456' })).rejects.toBeInstanceOf(
      BadRequestError,
    );

    expect(repo.consumePasswordReset).toHaveBeenCalledTimes(1);
    expect(repo.revokeAllForUser).toHaveBeenCalledTimes(1);
  });

  it('rejects when the compare-and-swap loses a race (concurrent double-submit)', async () => {
    // The lookup saw a live grant, but another request burned it before the write landed.
    const repo = resetRepo({ consumePasswordReset: jest.fn(async () => ({ count: 0 })) });

    await expect(
      new AuthService(repo).resetPassword({ token: TOKEN, new_password: 'NewPass123' }),
    ).rejects.toBeInstanceOf(BadRequestError);
    expect(repo.revokeAllForUser).not.toHaveBeenCalled();
  });

  it('rejects an expired grant without touching the password', async () => {
    const repo = resetRepo({
      findByPasswordResetTokenHash: jest.fn(async () => liveGrant({ password_reset_expires_at: new Date(Date.now() - 1) })),
    });
    await expect(
      new AuthService(repo).resetPassword({ token: TOKEN, new_password: 'NewPass123' }),
    ).rejects.toBeInstanceOf(BadRequestError);
    expect(repo.consumePasswordReset).not.toHaveBeenCalled();
  });

  it('rejects an unknown token with the same 400 (no enumeration)', async () => {
    const repo = resetRepo({ findByPasswordResetTokenHash: jest.fn(async () => null) });
    await expect(
      new AuthService(repo).resetPassword({ token: TOKEN, new_password: 'NewPass123' }),
    ).rejects.toBeInstanceOf(BadRequestError);
  });

  it('forbids a suspended account with 403 — a reset must not be a way back in', async () => {
    const repo = resetRepo({ findByPasswordResetTokenHash: jest.fn(async () => liveGrant({ status: 'SUSPENDED' })) });
    await expect(
      new AuthService(repo).resetPassword({ token: TOKEN, new_password: 'NewPass123' }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    expect(repo.consumePasswordReset).not.toHaveBeenCalled();
  });

  it('treats a soft-deleted account as an invalid token (400, not 403 — no existence oracle)', async () => {
    const repo = resetRepo({ findByPasswordResetTokenHash: jest.fn(async () => liveGrant({ deleted_at: new Date() })) });
    await expect(
      new AuthService(repo).resetPassword({ token: TOKEN, new_password: 'NewPass123' }),
    ).rejects.toBeInstanceOf(BadRequestError);
  });
});

describe('AuthService.forgotPassword', () => {
  it('issuing a second link overwrites the first grant — only the newest one can work', async () => {
    const repo = makeRepo({
      findUserBySignInId: jest.fn(async () => ({ id: 1n, email: 'owner@demo.test', status: 'ACTIVE' })),
      setPasswordResetGrant: jest.fn(async () => ({})),
    });
    const service = new AuthService(repo);

    await service.forgotPassword({ identifier: 'owner@demo.test' });
    await service.forgotPassword({ identifier: 'owner@demo.test' });

    const calls = jest.mocked(repo.setPasswordResetGrant).mock.calls as [bigint, string, Date][];
    expect(calls).toHaveLength(2);
    const [, firstHash] = calls[0] as [bigint, string, Date];
    const [, secondHash, secondExpiry] = calls[1] as [bigint, string, Date];
    expect(firstHash).not.toBe(secondHash);
    // 12h TTL, give or take the time the two calls took.
    expect(secondExpiry.getTime() - Date.now()).toBeGreaterThan(11.5 * 60 * 60 * 1000);
  });

  it('stays silent for an account with no email — nowhere to send it', async () => {
    const repo = makeRepo({
      findUserBySignInId: jest.fn(async () => ({ id: 7n, email: null, username: 'noy.test', status: 'ACTIVE' })),
      setPasswordResetGrant: jest.fn(async () => ({})),
    });
    await expect(new AuthService(repo).forgotPassword({ identifier: 'noy.test' })).resolves.toBeUndefined();
    expect(repo.setPasswordResetGrant).not.toHaveBeenCalled();
  });

  it('stays silent for an inactive account — a link it could never use', async () => {
    const repo = makeRepo({
      findUserBySignInId: jest.fn(async () => ({ id: 1n, email: 'owner@demo.test', status: 'INACTIVE' })),
      setPasswordResetGrant: jest.fn(async () => ({})),
    });
    await expect(new AuthService(repo).forgotPassword({ identifier: 'owner@demo.test' })).resolves.toBeUndefined();
    expect(repo.setPasswordResetGrant).not.toHaveBeenCalled();
  });

  it('stays silent for an unknown email (no enumeration, no grant written)', async () => {
    const repo = makeRepo({
      findUserBySignInId: jest.fn(async () => null),
      setPasswordResetGrant: jest.fn(async () => ({})),
    });
    await expect(new AuthService(repo).forgotPassword({ identifier: 'nobody@demo.test' })).resolves.toBeUndefined();
    expect(repo.setPasswordResetGrant).not.toHaveBeenCalled();
  });
});

/**
 * "Keep me signed in" — the three states of `remember_me`.
 *
 * The absent case is the one worth guarding hardest: it is what every client built before
 * the checkbox sends, and if it ever stops resolving to `REFRESH_TOKEN_EXPIRE_DAYS` those
 * clients silently drop to the short window on the day this deploys.
 */
describe('AuthService.login — session lifetime from remember_me', () => {
  async function loginWith(remember_me: boolean | undefined) {
    const password_hash = await hashPassword('Password123');
    const repo = makeRepo({
      findUserBySignInId: jest.fn(async () => ({
        id: 1n,
        password_hash,
        status: 'ACTIVE',
        organization_members: [{ organization_id: 2n, accepted_at: new Date() }],
      })),
    });
    const result = await new AuthService(repo).login(
      { identifier: 'owner@demo.test', password: 'Password123', remember_me },
      meta,
    );
    if (result.mfaRequired) throw new Error('expected tokens, got an MFA challenge');
    const [{ expiresAt }] = jest.mocked(repo.createSession).mock.calls[0] as [{ expiresAt: Date }];
    return {
      tokens: result.tokens,
      rowTtlSec: Math.round((expiresAt.getTime() - Date.now()) / 1000),
      jwtTtlSec: refreshTokenTtlSec(verifyRefreshToken(result.tokens.refreshToken)),
    };
  }

  it('leaves the lifetime untouched when the field is absent (an older client)', async () => {
    const { rowTtlSec, jwtTtlSec, tokens } = await loginWith(undefined);
    expect(jwtTtlSec).toBe(env.refreshTtlSec);
    expect(rowTtlSec).toBeCloseTo(env.refreshTtlSec, -1);
    expect(tokens.cookieMaxAgeMs).toBe(env.refreshTtlSec * 1000);
  });

  it('grants the long window when ticked', async () => {
    const { rowTtlSec, jwtTtlSec, tokens } = await loginWith(true);
    expect(jwtTtlSec).toBe(env.rememberTtlSec);
    expect(rowTtlSec).toBeCloseTo(env.rememberTtlSec, -1);
    expect(tokens.cookieMaxAgeMs).toBe(env.rememberTtlSec * 1000);
  });

  it('grants the short window when unticked, and a cookie with no Max-Age', async () => {
    const { rowTtlSec, jwtTtlSec, tokens } = await loginWith(false);
    expect(jwtTtlSec).toBe(env.shortTtlSec);
    expect(rowTtlSec).toBeCloseTo(env.shortTtlSec, -1);
    // null is what makes the cookie die with the browser rather than merely expire early.
    expect(tokens.cookieMaxAgeMs).toBeNull();
  });

  it('keeps absent, true and false as three distinct lifetimes', async () => {
    const [absent, ticked, unticked] = await Promise.all([loginWith(undefined), loginWith(true), loginWith(false)]);
    expect(new Set([absent.jwtTtlSec, ticked.jwtTtlSec, unticked.jwtTtlSec]).size).toBe(3);
  });

  it('carries the choice across a 2FA sign-in, and omits it entirely when absent', async () => {
    const password_hash = await hashPassword('Password123');
    const mfaUser = {
      id: 1n,
      password_hash,
      status: 'ACTIVE',
      mfa_enabled: true,
      organization_members: [{ organization_id: 2n, accepted_at: new Date() }],
    };
    const repo = makeRepo({ findUserBySignInId: jest.fn(async () => mfaUser) });
    const service = new AuthService(repo);

    for (const remember_me of [true, false] as const) {
      const r = await service.login({ identifier: 'owner@demo.test', password: 'Password123', remember_me }, meta);
      if (!r.mfaRequired) throw new Error('expected an MFA challenge');
      expect(verifyMfaChallengeToken(r.challenge.mfaToken).remember).toBe(remember_me);
    }

    const absent = await service.login({ identifier: 'owner@demo.test', password: 'Password123' }, meta);
    if (!absent.mfaRequired) throw new Error('expected an MFA challenge');
    expect(verifyMfaChallengeToken(absent.challenge.mfaToken).remember).toBeUndefined();
  });
});

/**
 * `expires_at` slides forward on every refresh. It must slide by THIS session's window, not
 * the global one — otherwise a 12-hour sign-in is quietly promoted back to a week roughly
 * fifteen minutes later, and the opt-out does nothing.
 */
describe('AuthService.refresh — the sliding window respects the session it belongs to', () => {
  function sessionRepo() {
    return makeRepo({
      findSessionById: jest.fn(async () => ({
        id: 3n,
        organization_id: 2n,
        revoked_at: null,
        expires_at: new Date(Date.now() + 60_000),
        refresh_token_hash: null,
        user_agent: 'jest',
        is_suspicious: false,
        created_at: new Date(),
        user: { id: 1n, status: 'ACTIVE' },
      })),
      touchSessionActivity: jest.fn(async () => ({ count: 1 })),
    });
  }

  /** The ttl the repo was told to slide by — `touchSessionActivity`'s 6th argument. */
  async function slideTtlFor(tokenTtlSec: number) {
    const repo = sessionRepo();
    await new AuthService(repo).refresh(signRefreshToken(1n, 3n, tokenTtlSec), meta);
    const call = jest.mocked(repo.touchSessionActivity).mock.calls[0] as unknown[];
    return call[5];
  }

  it('slides a short session by its own 12 hours, not the global window', async () => {
    await expect(slideTtlFor(env.shortTtlSec)).resolves.toBe(env.shortTtlSec);
  });

  it('slides a remembered session by its own 30 days', async () => {
    await expect(slideTtlFor(env.rememberTtlSec)).resolves.toBe(env.rememberTtlSec);
  });

  it('still refreshes a token minted before this feature, at the unchanged window', async () => {
    // A pre-existing session: its refresh token carries the global ttl and no remember claim,
    // exactly as every token issued before this shipped does. Nothing migrates it.
    await expect(slideTtlFor(env.refreshTtlSec)).resolves.toBe(env.refreshTtlSec);
  });
});

/**
 * `/auth/logout-all` runs `authGuard` alone, so the request carries no org context, and left to
 * itself the recorder files the row as a nameless platform-staff action in no org's Activity.
 * These pin what the service hands the recorder instead: the person, and the org their token
 * names. `tests/auth-logout-all-audit.test.ts` drives the route and checks the row it writes.
 */
describe('AuthService.logoutAll — the audit row', () => {
  const NOY = { id: 7n, name: 'Noy Keo', username: 'noy', email: 'noy@demo.test' };

  /** Three live sessions to revoke; the account lookup does whatever `findUserById` does. */
  function logoutRepo(findUserById: () => Promise<unknown>) {
    return makeRepo({
      revokeAllForUser: jest.fn(async () => ({ count: 3 })),
      findUserById: jest.fn(findUserById),
    });
  }

  function onlyRow(): AuditRecordInput {
    expect(recordAudit).toHaveBeenCalledTimes(1);
    return recordAudit.mock.calls[0]![0];
  }

  it('records it as the person, in the org they are signed in to — not as staff', async () => {
    const repo = logoutRepo(async () => NOY);

    await expect(new AuthService(repo).logoutAll(7n, 2n)).resolves.toBe(3);

    expect(repo.revokeAllForUser).toHaveBeenCalledWith(7n, 'LOGOUT_ALL');
    expect(onlyRow()).toMatchObject({
      action: AuditAction.LOGOUT,
      entityType: 'session',
      organizationId: 2n,
      severity: AuditSeverity.NOTICE,
      actor: { userId: 7n, name: 'Noy Keo', email: 'noy@demo.test' },
      after: { sessions_revoked: 3, scope: 'all_devices' },
    });
  });

  it('names an account with a blank name by its username, as every actor is', async () => {
    const repo = logoutRepo(async () => ({ ...NOY, name: '  ', email: null }));

    await new AuthService(repo).logoutAll(7n, 2n);

    expect(onlyRow().actor).toEqual({ userId: 7n, name: 'noy', email: null });
  });

  it('files a token with no org in no org — still as the person', async () => {
    const repo = logoutRepo(async () => NOY);

    await new AuthService(repo).logoutAll(7n, null);

    expect(onlyRow()).toMatchObject({ organizationId: null, actor: { userId: 7n } });
  });

  it('still signs out if the lookup fails: the row loses the name, not the person', async () => {
    const repo = logoutRepo(async () => {
      throw new Error('connection lost');
    });

    await expect(new AuthService(repo).logoutAll(7n, 2n)).resolves.toBe(3);

    expect(repo.revokeAllForUser).toHaveBeenCalledWith(7n, 'LOGOUT_ALL');
    expect(onlyRow()).toMatchObject({ organizationId: 2n, actor: { userId: 7n } });
  });
});
