import { jest } from '@jest/globals';
import type { NextFunction, Request, Response } from 'express';
import { SessionRevokedError, UnauthorizedError } from '@/common/errors';
import { authGuard } from '@/access/guards';
import { signAccessToken } from '@/access/tokens';
import {
  clearSessionStateCache,
  isSessionLive,
  noteSessionRevoked,
  noteUserSessionsRevoked,
  setSessionStateReader,
  type SessionLiveness,
} from '@/access/session-state';

/**
 * The regression these cover: revoking a session used to leave the signed-out device
 * fully usable until its access token expired, because the token alone was the proof.
 */

const FUTURE = new Date(Date.now() + 60_000);
const PAST = new Date(Date.now() - 60_000);

function live(userId = 1n): SessionLiveness {
  return { user_id: userId, revoked_at: null, expires_at: FUTURE };
}

function readerFor(rows: Record<string, SessionLiveness | null>) {
  return jest.fn(async (id: bigint) => rows[id.toString()] ?? null);
}

afterEach(() => {
  setSessionStateReader(null);
  clearSessionStateCache();
});

describe('session liveness', () => {
  it('with no reader wired, every session is live (library default)', async () => {
    await expect(isSessionLive(1n)).resolves.toBe(true);
  });

  it('a revoked session is not live', async () => {
    setSessionStateReader(readerFor({ '7': { user_id: 1n, revoked_at: PAST, expires_at: FUTURE } }));
    await expect(isSessionLive(7n)).resolves.toBe(false);
  });

  it('an expired session is not live', async () => {
    setSessionStateReader(readerFor({ '7': { user_id: 1n, revoked_at: null, expires_at: PAST } }));
    await expect(isSessionLive(7n)).resolves.toBe(false);
  });

  it('a session whose row is gone is not live', async () => {
    setSessionStateReader(readerFor({}));
    await expect(isSessionLive(7n)).resolves.toBe(false);
  });

  it('caches a live answer instead of reading per request', async () => {
    const reader = readerFor({ '7': live() });
    setSessionStateReader(reader);
    await isSessionLive(7n);
    await isSessionLive(7n);
    expect(reader).toHaveBeenCalledTimes(1);
  });

  it('a revoke in this process beats the cache TTL', async () => {
    const reader = readerFor({ '7': live() });
    setSessionStateReader(reader);
    expect(await isSessionLive(7n)).toBe(true);

    noteSessionRevoked(7n);

    expect(await isSessionLive(7n)).toBe(false);
    // Still one read: the poisoned entry answers without going back to the database.
    expect(reader).toHaveBeenCalledTimes(1);
  });

  it('sign-out-others kills the user’s other sessions but spares the caller', async () => {
    setSessionStateReader(readerFor({ '7': live(1n), '8': live(1n), '9': live(2n) }));
    await Promise.all([isSessionLive(7n), isSessionLive(8n), isSessionLive(9n)]);

    noteUserSessionsRevoked(1n, 7n);

    expect(await isSessionLive(7n)).toBe(true); // the device that pressed the button
    expect(await isSessionLive(8n)).toBe(false); // the one it signed out
    expect(await isSessionLive(9n)).toBe(true); // a different user entirely
  });
});

describe('authGuard session enforcement', () => {
  function runGuard(token: string | null): Promise<unknown> {
    const req = { headers: token ? { authorization: `Bearer ${token}` } : {} } as unknown as Request;
    return new Promise((resolve) => {
      void authGuard(req, {} as Response, ((err?: unknown) => resolve(err ?? req)) as NextFunction);
    });
  }

  it('refuses a still-valid token whose session was revoked', async () => {
    setSessionStateReader(readerFor({ '42': { user_id: 1n, revoked_at: PAST, expires_at: FUTURE } }));
    const result = await runGuard(signAccessToken(1n, 5n, 42n));
    expect(result).toBeInstanceOf(SessionRevokedError);
    expect((result as SessionRevokedError).code).toBe('session_revoked');
  });

  it('admits a token whose session is live', async () => {
    setSessionStateReader(readerFor({ '42': live() }));
    const result = await runGuard(signAccessToken(1n, 5n, 42n));
    expect(result).toMatchObject({ auth: { userId: 1n, orgId: 5n, sid: 42n } });
  });

  it('admits a legacy token that carries no sid (nothing to check)', async () => {
    setSessionStateReader(readerFor({}));
    const result = await runGuard(signAccessToken(1n, 5n, null));
    expect(result).toMatchObject({ auth: { userId: 1n, sid: null } });
  });

  it('still rejects a missing token', async () => {
    await expect(runGuard(null)).resolves.toBeInstanceOf(UnauthorizedError);
  });
});
