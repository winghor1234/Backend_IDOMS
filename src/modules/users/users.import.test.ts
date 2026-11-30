import type { RawRow } from '@/common/excel/types';
import {
  type ExistingMemberInfo,
  type UserImportContext,
  evaluateUserRow,
  parseUserRow,
  userKeyOf,
} from '@/modules/users/users.import';
import { userImportBody, userImportPreviewBody } from '@/modules/users/users.schema';

/**
 * DB-free tests for the bulk user import adapter. Locks the create-only decision, the
 * already-a-member and trashed-membership guards, role name resolution and the seat gate — plus the two rejections that deliberately carry no `field`.
 */
const raw = (values: Record<string, string>): RawRow => ({ row_number: 2, values });

const fullRow = (over: Record<string, string> = {}): Record<string, string> => ({
  email: 'noy@dokchampa.la',
  name: 'Noy Souk',
  role: 'Member',
  staff_id: '',
  staff_title: '',
  staff_note: '',
  ...over,
});

const ACTOR = 7n;

const ctx = (over: Partial<UserImportContext> = {}): UserImportContext => ({
  memberByEmail: new Map(),
  roleIdByName: new Map([['member', 10n]]),
  seats: null,
  actingUserId: ACTOR,
  canWriteBarcode: false,
  ...over,
});

/** A live member as the index carries them: Noy, Member, every optional blank. */
const member = (over: Partial<ExistingMemberInfo> = {}): ExistingMemberInfo => ({
  member_id: 5n,
  user_id: 50n,
  deleted_at: null,
  name: 'Noy Souk',
  role_id: 10n,
  is_owner: false,
  staff_id: null,
  staff_title: null,
  staff_note: null,
  barcode: null,
  ...over,
});

describe('userKeyOf', () => {
  it('lowercases the email', () => expect(userKeyOf(raw({ email: 'Noy@Dokchampa.LA' }))).toBe('noy@dokchampa.la'));
  it('returns null for a blank email', () => expect(userKeyOf(raw({ email: '  ' }))).toBeNull());
});

describe('parseUserRow', () => {
  it('parses a full row, lowercasing the email', () => {
    const result = parseUserRow(
      raw(
        fullRow({
          email: 'Noy@Dokchampa.LA',
          staff_id: 'S-12',
          staff_title: 'Barista',
          staff_note: 'Weekends',
        }),
      ),
    );
    expect(result).toEqual({
      ok: true,
      value: {
        email: 'noy@dokchampa.la',
        name: 'Noy Souk',
        role: 'Member',
        staff_id: 'S-12',
        staff_title: 'Barista',
        staff_note: 'Weekends',
      },
    });
  });

  it('nulls blank optional cells', () => {
    const result = parseUserRow(raw(fullRow({ name: '', staff_id: '' })));
    expect(result).toMatchObject({ ok: true, value: { name: null, staff_id: null } });
  });

  it.each([
    ['name', 121],
    ['staff_id', 121],
    ['staff_title', 121],
    ['staff_note', 501],
  ])('rejects an over-long %s', (field, length) => {
    const result = parseUserRow(raw(fullRow({ [field]: 'x'.repeat(length) })));
    expect(result.ok).toBe(false);
  });

});

describe('evaluateUserRow', () => {
  it('creates a resolvable row', () => {
    expect(evaluateUserRow(raw(fullRow()), ctx())).toEqual({ status: 'CREATE' });
  });

  it('UPDATES an email this org already has as a live member', () => {
    // Export Data's Users sheet is every current member; a create-only rule rejected all of them.
    const known = ctx({ memberByEmail: new Map([['noy@dokchampa.la', member()]]) });
    expect(evaluateUserRow(raw(fullRow()), known)).toEqual({
      status: 'UPDATE',
      detail: { matched_name: 'Noy Souk', matched_by: 'email' },
    });
  });

  it('matches an existing member case-insensitively', () => {
    const known = ctx({ memberByEmail: new Map([['noy@dokchampa.la', member()]]) });
    expect(evaluateUserRow(raw(fullRow({ email: 'NOY@DOKCHAMPA.LA' })), known).status).toBe('UPDATE');
  });

  describe('on an UPDATE, a blank cell means keep', () => {
    const known = () => ctx({ memberByEmail: new Map([['noy@dokchampa.la', member()]]) });

    it('role may be blank', () => {
      expect(evaluateUserRow(raw(fullRow({ role: '' })), known()).status).toBe('UPDATE');
    });

    it('a stated role must still resolve', () => {
      expect(evaluateUserRow(raw(fullRow({ role: 'Nope' })), known()).code).toBe('roleNotFound');
    });


    it('never runs the seat check — the member already holds a seat', () => {
      const full = ctx({ memberByEmail: new Map([['noy@dokchampa.la', member()]]), seats: { limit: 5, used: 5 } });
      expect(evaluateUserRow(raw(fullRow()), full).status).toBe('UPDATE');
    });
  });

  describe('role guards, pre-empted from assignRole', () => {
    const roles = new Map([
      ['member', 10n],
      ['manager', 11n],
      ['owner', 12n],
    ]);

    it("refuses to change the owner's role, but accepts the owner's own role repeated", () => {
      const owner = ctx({ roleIdByName: roles, memberByEmail: new Map([['noy@dokchampa.la', member({ is_owner: true, role_id: 12n })]]) });
      expect(evaluateUserRow(raw(fullRow({ role: 'Member' })), owner)).toMatchObject({
        status: 'ERROR',
        code: 'ownerRoleFixed',
        field: 'role',
      });
      expect(evaluateUserRow(raw(fullRow({ role: 'Owner' })), owner).status).toBe('UPDATE');
    });

    it("refuses to change the operator's own role", () => {
      const self = ctx({ roleIdByName: roles, memberByEmail: new Map([['noy@dokchampa.la', member({ user_id: ACTOR })]]) });
      expect(evaluateUserRow(raw(fullRow({ role: 'Manager' })), self).code).toBe('ownRoleFixed');
      expect(evaluateUserRow(raw(fullRow({ role: 'Member' })), self).status).toBe('UPDATE');
    });
  });

  describe('badge barcode', () => {
    it('is ignored when blank', () => {
      expect(evaluateUserRow(raw(fullRow({ barcode: '' })), ctx()).status).toBe('CREATE');
    });

    it('a change needs the permission — on a create, any value is a change', () => {
      expect(evaluateUserRow(raw(fullRow({ barcode: 'BDG-1' })), ctx()).code).toBe('barcodeForbidden');
      expect(evaluateUserRow(raw(fullRow({ barcode: 'BDG-1' })), ctx({ canWriteBarcode: true })).status).toBe('CREATE');
    });

    it('re-sending the stored code is not a change', () => {
      const known = ctx({ memberByEmail: new Map([['noy@dokchampa.la', member({ barcode: 'BDG-1' })]]) });
      expect(evaluateUserRow(raw(fullRow({ barcode: ' bdg-1 ' })), known).status).toBe('UPDATE');
      expect(evaluateUserRow(raw(fullRow({ barcode: 'BDG-2' })), known).code).toBe('barcodeForbidden');
    });

    it('rejects a wrong EAN-13 check digit even with the permission', () => {
      expect(evaluateUserRow(raw(fullRow({ barcode: '8850001000020' })), ctx({ canWriteBarcode: true }))).toMatchObject({
        code: 'barcodeInvalid',
        field: 'barcode',
        detail: { value: '8850001000020' },
      });
    });
  });

  it('distinguishes a TRASHED membership from a live one', () => {
    // A soft-deleted membership still owns @@unique([user_id, organization_id]), so re-inviting is
    // a raw P2002. This rejection is what turns that 500 into an instruction.
    const trashed = ctx({
      memberByEmail: new Map([['noy@dokchampa.la', member({ deleted_at: new Date('2026-01-01') })]]),
    });
    const decision = evaluateUserRow(raw(fullRow()), trashed);

    expect(decision.status).toBe('ERROR');
    expect(decision.code).toBe('memberTrashed');
    expect(decision.message).toContain('restore them from Trash');
  });

  describe('email', () => {
    it('requires one', () => {
      const decision = evaluateUserRow(raw(fullRow({ email: '  ' })), ctx());
      expect(decision.code).toBe('emailRequired');
      expect(decision.field).toBe('email');
    });

    it('rejects a malformed address with its own code, not a shape failure', () => {
      const decision = evaluateUserRow(raw(fullRow({ email: 'not-an-email' })), ctx());
      expect(decision.code).toBe('emailInvalid');
      expect(decision.detail).toEqual({ value: 'not-an-email' });
    });
  });

  describe('role', () => {
    it('requires one', () => {
      expect(evaluateUserRow(raw(fullRow({ role: '' })), ctx()).code).toBe('roleRequired');
    });

    it('errors on a role that does not resolve', () => {
      const decision = evaluateUserRow(raw(fullRow({ role: 'Shift Lead' })), ctx());
      expect(decision.code).toBe('roleNotFound');
      expect(decision.field).toBe('role');
      expect(decision.detail).toEqual({ value: 'Shift Lead' });
    });

    it('resolves case-insensitively', () => {
      expect(evaluateUserRow(raw(fullRow({ role: 'MEMBER' })), ctx())).toEqual({ status: 'CREATE' });
    });
  });

  describe('seat limit', () => {
    it('is skipped entirely when the plan sets no cap', () => {
      expect(evaluateUserRow(raw(fullRow()), ctx({ seats: null }), 9999)).toEqual({ status: 'CREATE' });
    });

    it('allows a row that fits', () => {
      expect(evaluateUserRow(raw(fullRow()), ctx({ seats: { limit: 5, used: 3 } }), 1)).toEqual({ status: 'CREATE' });
    });

    it('rejects the row that would exceed the cap', () => {
      const decision = evaluateUserRow(raw(fullRow()), ctx({ seats: { limit: 5, used: 3 } }), 2);
      expect(decision.status).toBe('ERROR');
      expect(decision.code).toBe('seatLimitExceeded');
      expect(decision.detail).toEqual({ limit: '5', used: '3', remaining: '2' });
    });

    it('carries NO field — no cell edit can create a seat', () => {
      // `field` promises "edit this cell and the rejection goes stale". Only removing a row or
      // upgrading the plan clears this one, so naming a column would promise a fix that isn't there.
      const decision = evaluateUserRow(raw(fullRow()), ctx({ seats: { limit: 1, used: 1 } }));
      expect(decision.code).toBe('seatLimitExceeded');
      expect(decision.field).toBeUndefined();
    });

    it('runs LAST, so a broken row reports its real problem instead', () => {
      const decision = evaluateUserRow(raw(fullRow({ role: 'Nope' })), ctx({ seats: { limit: 1, used: 1 } }));
      expect(decision.code).toBe('roleNotFound');
    });
  });

  it('surfaces a parse failure as an uncoded, unplaced ERROR', () => {
    const decision = evaluateUserRow(raw(fullRow({ staff_note: 'x'.repeat(501) })), ctx());

    expect(decision.status).toBe('ERROR');
    /**
     * Deliberately uncoded and unplaced. A shape failure names its own path inside the message, so
     * hanging it under a single input would point at the wrong one — and translating it would mean
     * a code per zod rule. Pinned so nobody "fixes" it into the coded table above.
     */
    expect(decision.field).toBeUndefined();
    expect(decision.code).toBeUndefined();
  });
});

describe('import bodies', () => {
  const row = { email: 'a@b.la', role: 'Member' };

  it('defaults send_invites to false and row_offset to 0', () => {
    const parsed = userImportBody.parse({ rows: [row] });
    // Off by default: a hundred memberships must not mean a hundred emails nobody asked for.
    expect(parsed.send_invites).toBe(false);
    expect(parsed.row_offset).toBe(0);
  });

  it('accepts an explicit send_invites', () => {
    expect(userImportBody.parse({ rows: [row], send_invites: true }).send_invites).toBe(true);
  });

  it('caps the COMMIT at 100 but the PREVIEW at 500', () => {
    // The asymmetry is deliberate — see the docblock on userImportBody. Pinned so a future edit
    // cannot quietly align them and hand runCommit 500 sequential invites.
    const rows = (n: number) => Array.from({ length: n }, () => row);

    expect(userImportBody.safeParse({ rows: rows(100) }).success).toBe(true);
    expect(userImportBody.safeParse({ rows: rows(101) }).success).toBe(false);
    expect(userImportPreviewBody.safeParse({ rows: rows(500) }).success).toBe(true);
    expect(userImportPreviewBody.safeParse({ rows: rows(501) }).success).toBe(false);
  });

  it('rejects an empty file', () => {
    expect(userImportPreviewBody.safeParse({ rows: [] }).success).toBe(false);
  });

});
