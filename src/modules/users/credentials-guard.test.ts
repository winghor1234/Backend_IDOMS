import { BadRequestError, CredentialsNotManagedError } from '@/common/errors';
import {
  assertCanManageCredentials,
  type CredentialsTarget,
  credentialsRefusal,
} from '@/modules/users/credentials-guard';

/**
 * The managed-account rule, as a truth table. Order matters where several reasons apply —
 * the first one is what the admin is told — so each row changes one fact from a target the
 * admin DOES manage.
 */
const MANAGED: CredentialsTarget = {
  userId: 5n,
  isOwner: false,
  accepted: true,
  isPlatformStaff: false,
  liveMemberships: 1,
  holdsUserManage: false,
};
const ADMIN = { userId: 9n, isOwner: false };
const OWNER = { userId: 1n, isOwner: true };

describe('credentialsRefusal', () => {
  it('lets an admin manage a staff member who belongs to this org alone', () => {
    expect(credentialsRefusal(MANAGED, ADMIN)).toBeNull();
  });

  it.each([
    ['yourself', { userId: 9n }, 'self'],
    ['the owner', { isOwner: true }, 'owner'],
    ['platform staff', { isPlatformStaff: true }, 'platform_staff'],
    ['someone in another org too', { liveMemberships: 2 }, 'other_org'],
    ['a fellow user-manager', { holdsUserManage: true }, 'peer_admin'],
  ] as const)('refuses %s', (_label, change, reason) => {
    expect(credentialsRefusal({ ...MANAGED, ...change }, ADMIN)).toBe(reason);
  });

  it('lets the owner manage a user-manager', () => {
    expect(credentialsRefusal({ ...MANAGED, holdsUserManage: true }, OWNER)).toBeNull();
  });

  it('still refuses the owner their own account through the admin tools', () => {
    expect(credentialsRefusal({ ...MANAGED, userId: 1n, isOwner: true }, OWNER)).toBe('self');
  });

  it('allows identity edits for a pending invitee, but not password operations', () => {
    const pending = { ...MANAGED, accepted: false };
    expect(credentialsRefusal(pending, ADMIN)).toBeNull();
    expect(credentialsRefusal(pending, ADMIN, { requireAccepted: true })).toBe('pending');
  });

  it('reports the more fundamental reason first', () => {
    // An owner is never "pending", but the owner rule must win over the acceptance one anyway.
    expect(
      credentialsRefusal({ ...MANAGED, isOwner: true, accepted: false }, ADMIN, {
        requireAccepted: true,
      }),
    ).toBe('owner');
  });
});

describe('assertCanManageCredentials', () => {
  it('throws 403 with the reason for a refusal', () => {
    expect(() => assertCanManageCredentials({ ...MANAGED, isOwner: true }, ADMIN)).toThrow(
      CredentialsNotManagedError,
    );
    try {
      assertCanManageCredentials({ ...MANAGED, isOwner: true }, ADMIN);
    } catch (err) {
      expect((err as CredentialsNotManagedError).details).toEqual({ reason: 'owner' });
    }
  });

  it('throws 400 for a pending invitee — re-sending the invite is the fix', () => {
    expect(() =>
      assertCanManageCredentials({ ...MANAGED, accepted: false }, ADMIN, { requireAccepted: true }),
    ).toThrow(BadRequestError);
  });

  it('passes silently when allowed', () => {
    expect(() => assertCanManageCredentials(MANAGED, ADMIN)).not.toThrow();
  });
});
