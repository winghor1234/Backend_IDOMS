import { jest } from '@jest/globals';
import type { Request } from 'express';
import { requestMeta } from '@/common/utils/request-meta';
import { sha256Hex } from '@/common/utils/hash';
import { verifyAccessToken } from '@/common/utils/token';
import { AuthService } from '@/modules/auth/auth.service';
import type { AuthRepository } from '@/modules/auth/auth.repository';
import { WebAuthnService } from '@/modules/auth/webauthn/webauthn.service';
import type { WebAuthnRepository } from '@/modules/auth/webauthn/webauthn.repository';
import type { WebAuthnAssertion } from '@/modules/auth/webauthn/webauthn.schema';
import {
  NotFoundError,
  UnauthorizedError,
  WebAuthnChallengeExpiredError,
  WebAuthnCredentialClonedError,
  WebAuthnVerificationError,
} from '@/common/errors';

const meta = requestMeta({
  ip: '127.0.0.1',
  headers: {},
  get: (name: string) => (name.toLowerCase() === 'user-agent' ? 'jest' : undefined),
} as unknown as Request);

const CHALLENGE = 'a-server-minted-challenge';

function b64url(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64url');
}

/** clientDataJSON as the browser sends it: base64url over JSON carrying the challenge. */
function clientData(challenge = CHALLENGE): string {
  return Buffer.from(
    JSON.stringify({ type: 'webauthn.get', challenge, origin: 'http://localhost:3100' }),
  ).toString('base64url');
}

/** Raw authenticator data: 32-byte RP ID hash, 1 flag byte, big-endian uint32 counter. */
function authenticatorData(counter: number): string {
  const bytes = new Uint8Array(37);
  bytes[32] = 0x05; // UP | UV
  new DataView(bytes.buffer).setUint32(33, counter, false);
  return b64url(bytes);
}

function assertion(overrides: { counter?: number; challenge?: string; id?: string } = {}): WebAuthnAssertion {
  return {
    id: 'Y3JlZC1pZA',
    rawId: 'Y3JlZC1pZA',
    type: 'public-key',
    response: {
      clientDataJSON: clientData(overrides.challenge),
      authenticatorData: authenticatorData(overrides.counter ?? 1),
      signature: 'c2ln',
    },
    clientExtensionResults: {},
    ...(overrides.id ? { id: overrides.id } : {}),
  } as WebAuthnAssertion;
}

const ACTIVE_USER = {
  id: 7n,
  name: 'Dok Champa Owner',
  email: 'owner@demo.test',
  status: 'ACTIVE',
  deleted_at: null,
  organization_members: [{ organization_id: 2n, accepted_at: new Date() }],
};

function storedCredential(counter: number, user: unknown = ACTIVE_USER) {
  return {
    id: 11n,
    credential_id: 'Y3JlZC1pZA',
    // Not a real COSE key: every test that reaches the library is asserting that it was
    // REJECTED, so a decodable key would only make the failure less obvious.
    public_key: 'bm90LWEta2V5',
    counter,
    transports: ['internal'],
    device_name: 'Test device',
    backed_up: false,
    created_at: new Date(),
    last_used_at: null,
    user,
  };
}

function makeRepo(overrides: Record<string, unknown> = {}) {
  return {
    findUserById: jest.fn(async () => ({ id: 7n, name: 'Owner', email: 'owner@demo.test', status: 'ACTIVE' })),
    listByUser: jest.fn(async () => []),
    listBySignInId: jest.fn(async () => []),
    findByCredentialId: jest.fn(async () => null),
    create: jest.fn(async () => storedCredential(0)),
    recordUse: jest.fn(async () => ({})),
    deleteForUser: jest.fn(async () => ({ count: 1 })),
    createChallenge: jest.fn(async () => ({})),
    consumeChallenge: jest.fn(async () => ({
      challenge_hash: sha256Hex(CHALLENGE),
      purpose: 'AUTHENTICATION',
      user_id: null,
      expires_at: new Date(Date.now() + 60_000),
    })),
    deleteExpiredChallenges: jest.fn(async () => ({ count: 0 })),
    ...overrides,
  } as unknown as WebAuthnRepository;
}

describe('WebAuthnService — challenge lifecycle', () => {
  it('stores only a HASH of the challenge it minted, never the challenge itself', async () => {
    const repo = makeRepo();
    const svc = new WebAuthnService(repo);

    const options = await svc.authenticationOptions();

    const call = (repo.createChallenge as jest.Mock).mock.calls[0]?.[0] as { challengeHash: string; purpose: string };
    expect(call.purpose).toBe('AUTHENTICATION');
    expect(call.challengeHash).toBe(sha256Hex(options.challenge));
    expect(call.challengeHash).not.toBe(options.challenge);
  });

  it('rejects a challenge that was already consumed', async () => {
    // Prisma throws P2025 from `delete` when the row is gone — the single-use guarantee.
    const repo = makeRepo({
      consumeChallenge: jest.fn(async () => {
        throw new Error('P2025: record not found');
      }),
    });
    await expect(new WebAuthnService(repo).verifyAuthentication(assertion())).rejects.toBeInstanceOf(
      WebAuthnChallengeExpiredError,
    );
  });

  it('rejects a challenge that has passed its expiry', async () => {
    const repo = makeRepo({
      consumeChallenge: jest.fn(async () => ({
        purpose: 'AUTHENTICATION',
        user_id: null,
        expires_at: new Date(Date.now() - 1_000),
      })),
    });
    await expect(new WebAuthnService(repo).verifyAuthentication(assertion())).rejects.toBeInstanceOf(
      WebAuthnChallengeExpiredError,
    );
  });

  it('refuses to redeem an ENROLMENT challenge as a sign-in', async () => {
    const repo = makeRepo({
      consumeChallenge: jest.fn(async () => ({
        purpose: 'REGISTRATION',
        user_id: 7n,
        expires_at: new Date(Date.now() + 60_000),
      })),
    });
    await expect(new WebAuthnService(repo).verifyAuthentication(assertion())).rejects.toBeInstanceOf(
      WebAuthnVerificationError,
    );
  });

  it('refuses an enrolment challenge minted for a DIFFERENT user', async () => {
    const repo = makeRepo({
      consumeChallenge: jest.fn(async () => ({
        purpose: 'REGISTRATION',
        user_id: 999n,
        expires_at: new Date(Date.now() + 60_000),
      })),
    });
    const registration = {
      id: 'Y3JlZC1pZA',
      rawId: 'Y3JlZC1pZA',
      type: 'public-key' as const,
      response: { clientDataJSON: clientData(), attestationObject: 'YXR0' },
      clientExtensionResults: {},
    };
    await expect(
      new WebAuthnService(repo).verifyRegistration(7n, registration, undefined, meta),
    ).rejects.toBeInstanceOf(WebAuthnVerificationError);
  });
});

describe('WebAuthnService — clone detection', () => {
  it('rejects a counter that went BACKWARDS on a counting authenticator', async () => {
    const repo = makeRepo({ findByCredentialId: jest.fn(async () => storedCredential(10)) });
    await expect(
      new WebAuthnService(repo).verifyAuthentication(assertion({ counter: 9 })),
    ).rejects.toBeInstanceOf(WebAuthnCredentialClonedError);
  });

  it('rejects a REPLAYED counter (equal, not lower)', async () => {
    const repo = makeRepo({ findByCredentialId: jest.fn(async () => storedCredential(10)) });
    await expect(
      new WebAuthnService(repo).verifyAuthentication(assertion({ counter: 10 })),
    ).rejects.toBeInstanceOf(WebAuthnCredentialClonedError);
  });

  it('does NOT delete the credential on a clone — that would be a replay-driven lockout', async () => {
    const repo = makeRepo({ findByCredentialId: jest.fn(async () => storedCredential(10)) });
    await expect(new WebAuthnService(repo).verifyAuthentication(assertion({ counter: 1 }))).rejects.toThrow();
    expect(repo.deleteForUser).not.toHaveBeenCalled();
  });

  it('ACCEPTS counter 0 against a stored 0 — Face ID and Windows Hello never count', async () => {
    // The regression guard must not fire here. It gets past clone detection and fails at
    // the signature check instead, which is what a non-cloned bad assertion should do.
    const repo = makeRepo({ findByCredentialId: jest.fn(async () => storedCredential(0)) });
    await expect(
      new WebAuthnService(repo).verifyAuthentication(assertion({ counter: 0 })),
    ).rejects.toBeInstanceOf(WebAuthnVerificationError);
  });
});

describe('WebAuthnService — identity resolution', () => {
  it('treats an unknown credential exactly like a bad signature', async () => {
    const repo = makeRepo({ findByCredentialId: jest.fn(async () => null) });
    await expect(new WebAuthnService(repo).verifyAuthentication(assertion())).rejects.toBeInstanceOf(
      WebAuthnVerificationError,
    );
  });

  it('refuses a credential belonging to a deactivated user', async () => {
    const repo = makeRepo({
      findByCredentialId: jest.fn(async () => storedCredential(0, { ...ACTIVE_USER, status: 'SUSPENDED' })),
    });
    await expect(new WebAuthnService(repo).verifyAuthentication(assertion())).rejects.toBeInstanceOf(
      WebAuthnVerificationError,
    );
  });

  it('refuses a credential belonging to a soft-deleted user', async () => {
    const repo = makeRepo({
      findByCredentialId: jest.fn(async () => storedCredential(0, { ...ACTIVE_USER, deleted_at: new Date() })),
    });
    await expect(new WebAuthnService(repo).verifyAuthentication(assertion())).rejects.toBeInstanceOf(
      WebAuthnVerificationError,
    );
  });
});

describe('WebAuthnService — sign-in options do not enumerate accounts', () => {
  it('returns ordinary options with an empty allow-list for an unknown email', async () => {
    const repo = makeRepo({ listBySignInId: jest.fn(async () => []) });
    const options = await new WebAuthnService(repo).authenticationOptions('nobody@demo.test');

    expect(options.allowCredentials).toEqual([]);
    expect(options.challenge).toBeTruthy();
    expect(options.userVerification).toBe('required');
  });

  it('names the account’s credentials when the email resolves', async () => {
    const repo = makeRepo({ listBySignInId: jest.fn(async () => [storedCredential(0)]) });
    const options = await new WebAuthnService(repo).authenticationOptions('owner@demo.test');

    // The library stamps `type: 'public-key'` onto every descriptor it emits.
    expect(options.allowCredentials).toEqual([{ id: 'Y3JlZC1pZA', transports: ['internal'], type: 'public-key' }]);
  });

  it('takes a USERNAME hint the same way — the lookup, not the service, tells them apart', async () => {
    const listBySignInId = jest.fn(async () => [storedCredential(0)]);
    const options = await new WebAuthnService(makeRepo({ listBySignInId })).authenticationOptions('noy.test');

    expect(listBySignInId).toHaveBeenCalledWith('noy.test');
    expect(options.allowCredentials).toHaveLength(1);
  });

  it('skips the lookup entirely with no hint — the discoverable-passkey tap', async () => {
    const listBySignInId = jest.fn(async () => []);
    await new WebAuthnService(makeRepo({ listBySignInId })).authenticationOptions(undefined);
    expect(listBySignInId).not.toHaveBeenCalled();
  });
});

describe('WebAuthnService — enrolment options', () => {
  it('excludes already-registered credentials and demands a verified platform authenticator', async () => {
    const repo = makeRepo({ listByUser: jest.fn(async () => [storedCredential(0)]) });
    const options = await new WebAuthnService(repo).registrationOptions(7n);

    expect(options.excludeCredentials).toEqual([{ id: 'Y3JlZC1pZA', transports: ['internal'], type: 'public-key' }]);
    expect(options.authenticatorSelection).toMatchObject({
      authenticatorAttachment: 'platform',
      userVerification: 'required',
      residentKey: 'preferred',
    });
  });

  it('401s when the token outlives the account it names', async () => {
    const repo = makeRepo({ findUserById: jest.fn(async () => null) });
    await expect(new WebAuthnService(repo).registrationOptions(7n)).rejects.toBeInstanceOf(UnauthorizedError);
  });
});

describe('WebAuthnService — removing a device', () => {
  it('deletes scoped to the owner', async () => {
    const repo = makeRepo();
    await new WebAuthnService(repo).deleteCredential(7n, 11n);
    expect(repo.deleteForUser).toHaveBeenCalledWith(11n, 7n);
  });

  it('404s another user’s credential rather than revealing that it exists', async () => {
    const repo = makeRepo({ deleteForUser: jest.fn(async () => ({ count: 0 })) });
    await expect(new WebAuthnService(repo).deleteCredential(7n, 11n)).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe('AuthService.webauthnLogin', () => {
  /** Only the methods `issueSession` touches. */
  function makeAuthRepo() {
    return {
      createSession: jest.fn(async () => ({ id: 3n })),
      bindSessionToken: jest.fn(async () => ({})),
      touchLastLogin: jest.fn(async () => ({})),
    } as unknown as AuthRepository;
  }

  it('issues the SAME session a password login would, tagged WEBAUTHN', async () => {
    const repo = makeAuthRepo();
    const webauthn = {
      verifyAuthentication: jest.fn(async () => ({
        id: 7n,
        name: 'Owner',
        email: 'owner@demo.test',
        organizationId: 2n,
      })),
    } as unknown as WebAuthnService;

    const tokens = await new AuthService(repo, webauthn).webauthnLogin(
      { response: assertion() },
      meta,
    );

    const decoded = verifyAccessToken(tokens.accessToken);
    expect(decoded.sub).toBe(7n);
    // The org claim proves it went through the same activeOrg resolution as /login.
    expect(decoded.org_id).toBe(2n);
    expect(repo.createSession).toHaveBeenCalledTimes(1);
    expect((repo.createSession as jest.Mock).mock.calls[0]?.[0]).toMatchObject({
      userId: 7n,
      organizationId: 2n,
      loginMethod: 'WEBAUTHN',
    });
    expect(repo.touchLastLogin).toHaveBeenCalledWith(7n);
  });

  it('honours "keep me signed in" exactly as password login does', async () => {
    const repo = makeAuthRepo();
    const webauthn = {
      verifyAuthentication: jest.fn(async () => ({ id: 7n, name: null, email: null, organizationId: null })),
    } as unknown as WebAuthnService;

    // `false` means a shared desk: a session cookie with no Max-Age at all.
    const shared = await new AuthService(repo, webauthn).webauthnLogin(
      { response: assertion(), remember_me: false },
      meta,
    );
    expect(shared.cookieMaxAgeMs).toBeNull();

    const remembered = await new AuthService(repo, webauthn).webauthnLogin(
      { response: assertion(), remember_me: true },
      meta,
    );
    expect(remembered.cookieMaxAgeMs).toBeGreaterThan(0);
  });

  it('does not mint a session when the assertion fails', async () => {
    const repo = makeAuthRepo();
    const webauthn = {
      verifyAuthentication: jest.fn(async () => {
        throw new WebAuthnVerificationError();
      }),
    } as unknown as WebAuthnService;

    await expect(
      new AuthService(repo, webauthn).webauthnLogin({ response: assertion() }, meta),
    ).rejects.toBeInstanceOf(WebAuthnVerificationError);
    expect(repo.createSession).not.toHaveBeenCalled();
  });
});
