import { IdentityConflictError } from '@/common/errors';
import { identityRaceError, planAccountProvisioning } from '@/modules/users/account-provisioning';

/** The create decision table shared by the portal's Add staff and the console's two create paths. */
const NONE = { byEmail: null, byUsername: null };

describe('planAccountProvisioning', () => {
  it('creates a brand-new account with a setup link by default', () => {
    expect(
      planAccountProvisioning({ email: 'a@b.co', username: null, credential: 'invite', ...NONE }),
    ).toEqual({ kind: 'create', withPassword: false });
  });

  it('creates a brand-new, username-only account with a password', () => {
    expect(
      planAccountProvisioning({
        email: null,
        username: 'noy.test',
        credential: 'password',
        ...NONE,
      }),
    ).toEqual({ kind: 'create', withPassword: true });
  });

  it('joins an existing account found by EMAIL when invited', () => {
    expect(
      planAccountProvisioning({
        email: 'a@b.co',
        username: null,
        credential: 'invite',
        byEmail: { id: 50n, username: 'old.name' },
        byUsername: null,
      }),
    ).toEqual({ kind: 'join', userId: 50n });
  });

  it("accepts the existing account's own username alongside its email", () => {
    expect(
      planAccountProvisioning({
        email: 'a@b.co',
        username: 'old.name',
        credential: 'invite',
        byEmail: { id: 50n, username: 'old.name' },
        byUsername: { id: 50n, username: 'old.name' },
      }),
    ).toEqual({ kind: 'join', userId: 50n });
  });

  it('never sets a password on an existing account', () => {
    expect(() =>
      planAccountProvisioning({
        email: 'a@b.co',
        username: null,
        credential: 'password',
        byEmail: { id: 50n, username: null },
        byUsername: null,
      }),
    ).toThrow(IdentityConflictError);
  });

  it("refuses a username that differs from the existing account's", () => {
    try {
      planAccountProvisioning({
        email: 'a@b.co',
        username: 'new.name',
        credential: 'invite',
        byEmail: { id: 50n, username: 'old.name' },
        byUsername: null,
      });
      throw new Error('expected a conflict');
    } catch (err) {
      expect((err as IdentityConflictError).details).toEqual({
        field: 'username',
        reason: 'username_mismatch',
      });
    }
  });

  it('never joins by USERNAME — a taken one is a conflict, with the suggestion passed through', () => {
    try {
      planAccountProvisioning({
        email: null,
        username: 'noy',
        credential: 'invite',
        byEmail: null,
        byUsername: { id: 60n, username: 'noy' },
        usernameSuggestion: 'noy.dokchampa',
      });
      throw new Error('expected a conflict');
    } catch (err) {
      expect((err as IdentityConflictError).details).toEqual({
        field: 'username',
        reason: 'taken',
        suggestion: 'noy.dokchampa',
      });
    }
  });
});

describe('identityRaceError', () => {
  const p2002 = (fields: string[]) =>
    Object.assign(new Error('Unique constraint failed'), {
      code: 'P2002',
      meta: { driverAdapterError: { cause: { constraint: { fields } } } },
    });

  it('maps a lost username race to a 409 on the username', () => {
    expect(identityRaceError(p2002(['username']))?.details).toMatchObject({
      field: 'username',
      reason: 'taken',
    });
  });

  it('maps a lost email race to a 409 on the email', () => {
    expect(identityRaceError(p2002(['email']))?.details).toMatchObject({
      field: 'email',
      reason: 'taken',
    });
  });

  it('reads the legacy meta.target shape too', () => {
    const legacy = Object.assign(new Error('x'), { code: 'P2002', meta: { target: ['username'] } });
    expect(identityRaceError(legacy)?.details).toMatchObject({ field: 'username' });
  });

  it('leaves every other error alone', () => {
    expect(identityRaceError(p2002(['barcode']))).toBeNull();
    expect(identityRaceError(new Error('boom'))).toBeNull();
  });
});
