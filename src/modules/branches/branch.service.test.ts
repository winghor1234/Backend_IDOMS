import type { withTransaction } from '@/infra/prisma';
import type { BranchRepository, BranchRow } from '@/modules/branches/branch.repository';
import type { BranchUsage } from '@/modules/branches/branch.rules';
import { BranchService } from '@/modules/branches/branch.service';

const ORG = 1n;
const USER = 9n;

function branch(id: bigint, code: string, over: Partial<BranchRow> = {}): BranchRow {
  return {
    id,
    organization_id: ORG,
    code,
    name: `ສາຂາ ${code}`,
    type: 'PROVINCIAL',
    area: null,
    phone: null,
    email: null,
    address: null,
    province_id: null,
    district_id: null,
    village_id: null,
    province: null,
    district: null,
    village: null,
    latitude: null,
    longitude: null,
    is_main: false,
    is_active: true,
    accepts_intake: true,
    created_by: null,
    updated_by: null,
    created_at: new Date(0),
    updated_at: new Date(0),
    ...over,
  };
}

/** Runs the callback straight away: the fake repo's `withDb` ignores the client. */
const noTransaction = ((fn: (tx: never) => Promise<unknown>) => fn(undefined as never)) as unknown as typeof withTransaction;
const people = { lookup: async () => () => null };

/** In-memory repository: just enough of BranchRepository for the service rules. */
function setup(usage: Record<string, BranchUsage> = {}, members: bigint[] = [USER], userBranch: bigint | null = null) {
  const rows: BranchRow[] = [
    branch(1n, 'HQ-VTE', { is_main: true }),
    branch(2n, 'BR-LPB'),
    branch(3n, 'BR-OFF', { is_active: false }),
  ];
  const managers: bigint[] = [];
  const deleted: bigint[] = [];
  const repo = {
    withDb: () => repo,
    findInOrg: async (_o: bigint, id: bigint) => rows.find((r) => r.id === id) ?? null,
    findByCode: async (_o: bigint, code: string) => rows.find((r) => r.code === code) ?? null,
    hasMain: async () => rows.some((r) => r.is_main),
    usage: async (_o: bigint, ids: bigint[]) =>
      new Map(ids.map((id) => [id.toString(), usage[id.toString()] ?? { members: 0, companies: 0 }])),
    managers: async () => managers.map((id) => ({ user: { id, name: 'ທ່ານ ຫົວໜ້າ', email: null, username: null } })),
    openObligations: async () => 0,
    create: async (data: Partial<BranchRow>) => {
      const row = branch(100n, data.code!, data);
      rows.push(row);
      return row;
    },
    update: async (id: bigint, data: Partial<BranchRow>) => Object.assign(rows.find((r) => r.id === id)!, data),
    clearMain: async () => {
      for (const r of rows) r.is_main = false;
    },
    delete: async (id: bigint) => deleted.push(id),
    memberBranch: async () => rows.find((r) => r.id === userBranch) ?? null,
    mainId: async () => rows.find((r) => r.is_main)?.id ?? null,
    isActiveMember: async (_o: bigint, userId: bigint) => members.includes(userId),
    addManager: async (_b: bigint, userId: bigint) => managers.push(userId),
  };
  const service = new BranchService(repo as unknown as BranchRepository, noTransaction, people);
  return { service, rows, deleted, managers };
}

describe('BranchService', () => {
  it('moves the main flag: the new main branch is switched on, the old one demoted', async () => {
    const { service, rows } = setup();
    rows[1]!.is_active = false;
    const d = await service.update(ORG, USER, 2n, { is_main: true });
    expect(d.is_main).toBe(true);
    expect(d.is_active).toBe(true);
    expect(rows[0]!.is_main).toBe(false);
  });

  it('refuses to switch the main branch off', async () => {
    const { service } = setup();
    await expect(service.update(ORG, USER, 1n, { is_active: false })).rejects.toThrow(/main branch/);
  });

  it('refuses a code another branch uses (409 with its name)', async () => {
    const { service } = setup();
    await expect(service.update(ORG, USER, 2n, { code: 'HQ-VTE' })).rejects.toMatchObject({
      statusCode: 409,
      code: 'branch_conflict',
    });
  });

  it('deletes only an unused, non-main branch', async () => {
    const { service, deleted } = setup({ '2': { members: 2, companies: 0 } });
    await expect(service.remove(ORG, 1n)).rejects.toMatchObject({ code: 'branch_in_use' });
    await expect(service.remove(ORG, 2n)).rejects.toMatchObject({ code: 'branch_in_use' });
    await service.remove(ORG, 3n);
    expect(deleted).toEqual([3n]);
  });

  it('adds only active members as branch heads', async () => {
    const { service, managers } = setup();
    await expect(service.addManager(ORG, USER, 2n, 77n)).rejects.toThrow(/active member/);
    const d = await service.addManager(ORG, USER, 2n, USER);
    expect(managers).toEqual([USER]);
    expect(d.managers.map((m) => m.user_id)).toEqual([USER]);
  });

  it('assigns only an active branch — unless the record already had it', async () => {
    const { service } = setup();
    await expect(service.assertAssignable(ORG, 3n)).rejects.toThrow(/switched off/);
    await expect(service.assertAssignable(ORG, 3n, 3n)).resolves.toBeUndefined();
    await expect(service.assertAssignable(ORG, 404n)).rejects.toThrow(/Unknown branch/);
    await expect(service.assertAssignable(ORG, null)).resolves.toBeUndefined();
  });

  describe('companyBranch (data scope)', () => {
    it('files a new business under the own branch, else the main one', async () => {
      expect(await setup({}, [USER], 2n).service.companyBranch(ORG, USER, undefined)).toBe(2n);
      expect(await setup().service.companyBranch(ORG, USER, undefined)).toBe(1n);
      expect(await setup({}, [USER], 1n).service.companyBranch(ORG, USER, 2n)).toBe(2n);
    });

    it('keeps provincial staff inside their branch', async () => {
      const { service } = setup({}, [USER], 2n);
      await expect(service.companyBranch(ORG, USER, 1n)).rejects.toMatchObject({ statusCode: 403 });
      await expect(service.companyBranch(ORG, USER, undefined, 1n)).rejects.toMatchObject({ statusCode: 403 });
      expect(await service.companyBranch(ORG, USER, undefined, 2n)).toBeUndefined();
    });
  });
});
