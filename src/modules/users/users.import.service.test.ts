import { jest } from '@jest/globals';

import { ConflictError, PlanLimitExceededError } from '@/common/errors';
import type { RawRow } from '@/common/excel/types';
import type { ExistingMemberInfo } from '@/modules/users/users.import';
import type { UserImportWrites } from '@/modules/users/users.import.service';
import type { UsersRepository } from '@/modules/users/users.repository';

/**
 * Unit tests for the import ORCHESTRATION — everything `users.import.test.ts` cannot reach because
 * it lives between rows rather than inside one.
 *
 * Everything the service touches arrives through constructor DI, so the only module that needs
 * stubbing is the audit recorder, which writes to the database.
 */

const recordImportAudit = jest.fn<(entityType: string, result: { created_count: number }) => void>();
jest.unstable_mockModule('@/common/excel/import-audit', () => ({
  recordImportAudit,
  recordExportAudit: jest.fn(),
}));

const { UsersImportService } = await import('@/modules/users/users.import.service');

const ORG = 1n;
const ACTOR = 7n;

type MemberIndex = Map<string, ExistingMemberInfo>;

interface Stubs {
  members?: MemberIndex;
  /** Extra roles beyond the harness's Member (id 10). */
  roles?: Array<[string, bigint]>;
  onInvite?: () => Promise<unknown>;
  canWriteBarcode?: boolean;
}

/** A live member as the index carries them — Member, every optional blank. */
const member = (over: Partial<ExistingMemberInfo> = {}): ExistingMemberInfo => ({
  member_id: 5n,
  user_id: 50n,
  deleted_at: null,
  name: 'Person 0',
  role_id: 10n,
  is_owner: false,
  staff_id: null,
  staff_title: null,
  staff_note: null,
  barcode: null,
  ...over,
});

/** Records every `invite()` the commit made, in order, with the flag it was given. */
const invited: Array<{ email: string; sendEmail: boolean; barcode: string | undefined }> = [];
/** Every UPDATE-path write, in order, so a no-op re-import can be shown to write nothing. */
const roleWrites: Array<{ userId: bigint; roleId: bigint }> = [];
const profileWrites: Array<{ userId: bigint; input: Record<string, unknown> }> = [];
const nameWrites: Array<{ userId: bigint; name: string | null | undefined }> = [];

function build(stubs: Stubs = {}) {
  const repo = {
    memberEmailIndex: async () => stubs.members ?? (new Map() as MemberIndex),
    roleNameIndex: async () => new Map<string, bigint>([['member', 10n], ...(stubs.roles ?? [])]),
  } as unknown as UsersRepository;


  // Typed explicitly rather than inferred: the service always passes all four arguments, and an
  // inferred default parameter widens `sendEmail` to `unknown` under jest's mock typings.
  const invite = jest.fn<
    (org: bigint, actor: bigint, input: { email: string; barcode?: string }, sendEmail: boolean) => Promise<void>
  >(async (_org, _actor, input, sendEmail) => {
    invited.push({ email: input.email, sendEmail, barcode: input.barcode });
    if (stubs.onInvite) await stubs.onInvite();
  });
  const assignRole = jest.fn<(org: bigint, userId: bigint, actor: bigint, input: { role_id: bigint }) => Promise<void>>(
    async (_org, userId, _actor, input) => {
      roleWrites.push({ userId, roleId: input.role_id });
    },
  );
  const updateProfile = jest.fn<(org: bigint, userId: bigint, input: Record<string, unknown>) => Promise<void>>(
    async (_org, userId, input) => {
      profileWrites.push({ userId, input });
    },
  );
  const update = jest.fn<(org: bigint, userId: bigint, input: { name?: string | null }) => Promise<void>>(
    async (_org, userId, input) => {
      nameWrites.push({ userId, name: input.name });
    },
  );
  const writes = { invite, assignRole, updateProfile, update } as unknown as UserImportWrites;

  const service = new UsersImportService(repo, writes);
  const canWriteBarcode = stubs.canWriteBarcode ?? false;
  return {
    service,
    writes,
    dryRun: (rows: RawRow[]) => service.preview(ORG, ACTOR, rows, canWriteBarcode),
    commit: (rows: RawRow[], sendInvites = false) => service.commitRows(ORG, ACTOR, rows, canWriteBarcode, sendInvites),
  };
}

/** One sheet row. `row_number` mirrors what the controller derives (index + 2). */
const row = (index: number, over: Record<string, string> = {}): RawRow => ({
  row_number: index + 2,
  values: {
    email: `person${index}@dokchampa.la`,
    name: `Person ${index}`,
    role: 'Member',
    staff_id: '',
    staff_title: '',
    staff_note: '',
    ...over,
  },
});

beforeEach(() => {
  invited.length = 0;
  roleWrites.length = 0;
  profileWrites.length = 0;
  nameWrites.length = 0;
  recordImportAudit.mockClear();
});

describe('preview', () => {
  it('never rejects on seats (this system sets no cap)', async () => {
    const { dryRun } = build();
    const rows = Array.from({ length: 50 }, (_v, i) => row(i));
    const preview = await dryRun(rows);

    expect(preview.summary.create_count).toBe(50);
    expect(preview.summary.error_count).toBe(0);
  });

  it('flags a row that failed for another reason without blocking the rest', async () => {
    const { dryRun } = build();
    const preview = await dryRun([row(0), row(1, { role: 'Nope' }), row(2)]);

    expect(preview.rows.map((r) => r.status)).toEqual(['CREATE', 'ERROR', 'CREATE']);
    expect(preview.rows[1]?.code).toBe('roleNotFound');
  });

  it('flags an intra-file duplicate', async () => {
    const { dryRun } = build();
    const dup = row(1, { email: 'person0@dokchampa.la' });
    const preview = await dryRun([row(0), dup, row(2)]);

    expect(preview.rows.map((r) => r.status)).toEqual(['CREATE', 'ERROR', 'CREATE']);
    expect(preview.rows[1]?.code).toBe('duplicateInFile');
  });
});

describe('commitRows', () => {
  it('invites every valid row and reports CREATED', async () => {
    const { dryRun, commit } = build();
    const result = await commit([row(0), row(1)]);

    expect(result.created_count).toBe(2);
    expect(result.failed_count).toBe(0);
    expect(result.updated_count).toBe(0);
    expect(invited.map((i) => i.email)).toEqual(['person0@dokchampa.la', 'person1@dokchampa.la']);
  });

  it('forwards send_invites to invite()', async () => {
    const { dryRun, commit } = build();
    await commit([row(0)], true);
    expect(invited[0]?.sendEmail).toBe(true);

    invited.length = 0;
    await commit([row(0)]);
    expect(invited[0]?.sendEmail).toBe(false);
  });

  it('maps a plan-limit rejection back to the code the preview used', async () => {
    const { dryRun, commit } = build({
      onInvite: async () => {
        throw new PlanLimitExceededError("You've reached the Growth plan's users limit", {
          limit_key: 'max_users',
          limit: 5,
          current: 5,
          plan_name: 'Growth',
        });
      },
    });
    const result = await commit([row(0)]);

    expect(result.failed_count).toBe(1);
    expect(result.items[0]?.code).toBe('seatLimitExceeded');
  });

  it('maps a mid-import conflict to alreadyMember', async () => {
    const { dryRun, commit } = build({
      onInvite: async () => {
        throw new ConflictError('User is already a member of this organization');
      },
    });
    const result = await commit([row(0)]);

    expect(result.items[0]?.code).toBe('alreadyMember');
    expect(result.items[0]?.field).toBe('email');
  });

  it('maps a raw P2002 to membershipConflict rather than throwing', async () => {
    // The trashed-membership case: `@@unique([user_id, organization_id])` is not partial on
    // `deleted_at`, so a removed member's row still owns the pair. The preview pre-empts this;
    // this catch is for the row it could not have seen.
    const { dryRun, commit } = build({
      onInvite: async () => {
        throw Object.assign(new Error('Unique constraint failed'), { code: 'P2002' });
      },
    });
    const result = await commit([row(0)]);

    expect(result.items[0]?.status).toBe('FAILED');
    expect(result.items[0]?.code).toBe('membershipConflict');
  });

  it('rejects a row the preview would have rejected, without calling invite()', async () => {
    const { dryRun, commit } = build();
    const result = await commit([row(0, { role: 'Nope' })]);

    expect(result.items[0]?.code).toBe('roleNotFound');
    expect(invited).toHaveLength(0);
  });

  it('records one audit row for an import that wrote something', async () => {
    const { dryRun, commit } = build();
    await commit([row(0)]);
    expect(recordImportAudit).toHaveBeenCalledTimes(1);
  });

  it('hands an all-failed result to the recorder, which drops it', async () => {
    const { dryRun, commit } = build();
    await commit([row(0, { role: 'Nope' })]);
    // The service calls the recorder unconditionally; `recordImportAudit` is what decides an
    // all-failed import wrote nothing worth an audit row. Pinned from this side so the zero counts
    // it relies on keep arriving.
    expect(recordImportAudit).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ created_count: 0, updated_count: 0 }),
    );
  });
});

describe('commitRows — UPDATE', () => {
  const stored = (over: Partial<ExistingMemberInfo> = {}) => new Map([['person0@dokchampa.la', member(over)]]);
  const MORE_ROLES: Array<[string, bigint]> = [
    ['manager', 11n],
    ['owner', 12n],
  ];

  it('reports UPDATED for a member the org already has, and never invites', async () => {
    const { commit } = build({ members: stored() });
    const result = await commit([row(0)]);
    expect(result.updated_count).toBe(1);
    expect(result.items[0]).toMatchObject({ status: 'UPDATED', detail: { matched_name: 'Person 0', matched_by: 'email' } });
    expect(invited).toHaveLength(0);
  });

  it('writes NOTHING when the row repeats what is stored — an unedited export is a no-op', async () => {
    const { commit } = build({ members: stored() });
    await commit([row(0)]);
    expect(roleWrites).toEqual([]);
    expect(profileWrites).toEqual([]);
    expect(nameWrites).toEqual([]);
  });

  it('keeps every stored value a blank cell does not state', async () => {
    const { commit } = build({
      members: stored({ staff_title: 'Barista', barcode: 'BDG-0001' }),
    });
    await commit([row(0, { name: '', role: '', staff_title: '' })]);
    expect(roleWrites).toEqual([]);
    expect(profileWrites).toEqual([]);
    expect(nameWrites).toEqual([]);
  });

  it('changes the role through assignRole only when it differs', async () => {
    const { commit } = build({ members: stored(), roles: MORE_ROLES });
    await commit([row(0, { role: 'Manager' })]);
    expect(roleWrites).toEqual([{ userId: 50n, roleId: 11n }]);
    expect(profileWrites).toEqual([]);
  });

  it('sends the FULL profile, stored values filling the blanks, when one profile cell changes', async () => {
    const { commit } = build({ members: stored({ staff_title: 'Barista', staff_note: 'Mornings' }) });
    await commit([row(0, { staff_id: 'S-1' })]);
    expect(profileWrites).toEqual([
      {
        userId: 50n,
        input: { staff_id: 'S-1', staff_title: 'Barista', staff_note: 'Mornings' },
      },
    ]);
  });

  it('renames through update(), platform-wide, when the name cell differs', async () => {
    const { commit } = build({ members: stored() });
    await commit([row(0, { name: 'Person Zero' })]);
    expect(nameWrites).toEqual([{ userId: 50n, name: 'Person Zero' }]);
  });

  it("pre-empts a change to the OWNER's role as a coded rejection, without writing", async () => {
    const { commit } = build({ members: stored({ is_owner: true, role_id: 12n }), roles: MORE_ROLES });
    const result = await commit([row(0, { role: 'Member' })]);
    expect(result.items[0]).toMatchObject({ status: 'FAILED', code: 'ownerRoleFixed', field: 'role' });
    expect(roleWrites).toEqual([]);

    // The same owner row with their own role repeated is an ordinary UPDATE.
    const again = await commit([row(0, { role: 'Owner' })]);
    expect(again.items[0]?.status).toBe('UPDATED');
  });

  it("pre-empts a change to the operator's OWN role", async () => {
    const { commit } = build({ members: stored({ user_id: ACTOR }), roles: MORE_ROLES });
    const result = await commit([row(0, { role: 'Manager' })]);
    expect(result.items[0]).toMatchObject({ status: 'FAILED', code: 'ownRoleFixed', field: 'role' });
  });


  describe('badge barcode', () => {
    it('re-importing the stored barcode is not a write and needs no permission', async () => {
      const { commit } = build({ members: stored({ barcode: 'BDG-0001' }) });
      const result = await commit([row(0, { barcode: 'bdg-0001' })]);
      expect(result.items[0]?.status).toBe('UPDATED');
      expect(profileWrites).toEqual([]);
    });

    it('a CHANGE without the permission fails the row on the barcode cell', async () => {
      const { commit } = build({ members: stored({ barcode: 'BDG-0001' }) });
      const result = await commit([row(0, { barcode: 'BDG-0002' })]);
      expect(result.items[0]).toMatchObject({ status: 'FAILED', code: 'barcodeForbidden', field: 'barcode' });
      expect(profileWrites).toEqual([]);
    });

    it('a CHANGE with the permission goes through updateProfile with the new code', async () => {
      const { commit } = build({ members: stored({ barcode: 'BDG-0001' }), canWriteBarcode: true });
      await commit([row(0, { barcode: 'BDG-0002' })]);
      expect(profileWrites[0]?.input).toMatchObject({ barcode: 'BDG-0002' });
    });

    it('a barcode on a NEW member needs the permission too, and reaches invite()', async () => {
      const denied = build();
      const rejected = await denied.commit([row(0, { barcode: 'BDG-0009' })]);
      expect(rejected.items[0]).toMatchObject({ status: 'FAILED', code: 'barcodeForbidden' });

      const allowed = build({ canWriteBarcode: true });
      await allowed.commit([row(0, { barcode: 'BDG-0009' })]);
      expect(invited[0]?.barcode).toBe('BDG-0009');
    });

    it('a malformed EAN-13 is refused whatever the permission', async () => {
      const { commit } = build({ canWriteBarcode: true });
      const result = await commit([row(0, { barcode: '8850001000020' })]);
      expect(result.items[0]).toMatchObject({ status: 'FAILED', code: 'barcodeInvalid', field: 'barcode' });
    });
  });
});
