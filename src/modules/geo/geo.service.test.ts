import type { GeoLevel } from '@/generated/prisma/client';
import type { withTransaction } from '@/infra/prisma';
import type { GeoRepository, GeoRow, UsageCounts } from '@/modules/geo/geo.repository';
import { GeoService } from '@/modules/geo/geo.service';

const ORG = 1n;
const USER = 9n;

function area(id: bigint, level: GeoLevel, code: string, nameLo: string, parent: GeoRow['parent'] = null, children = 0): GeoRow {
  return {
    id,
    organization_id: ORG,
    level,
    parent_id: parent?.id ?? null,
    code,
    name_lo: nameLo,
    name_en: null,
    is_active: true,
    created_by: null,
    updated_by: null,
    created_at: new Date(0),
    updated_at: new Date(0),
    parent,
    _count: { children },
  };
}

const capital = area(1n, 'PROVINCE', 'P01', 'ນະຄອນຫຼວງວຽງຈັນ', null, 1);
const district = area(2n, 'DISTRICT', 'D0101', 'ຈັນທະບູລີ', { id: 1n, name_lo: capital.name_lo, level: 'PROVINCE', parent: null });
const empty = area(3n, 'PROVINCE', 'P18', 'ໄຊສົມບູນ');
const closed = { ...area(4n, 'DISTRICT', 'D0199', 'ເກົ່າ', { id: 1n, name_lo: capital.name_lo, level: 'PROVINCE', parent: null }), is_active: false };

/** Runs the callback straight away: the fake repo's `withDb` ignores the client. */
const noTransaction = ((fn: (tx: never) => Promise<unknown>) => fn(undefined as never)) as unknown as typeof withTransaction;

/** In-memory repository: just enough of GeoRepository for the service rules. */
function fakeRepo(projectsByArea: Record<string, number> = {}) {
  const rows: GeoRow[] = [capital, district, empty, closed];
  const deleted: bigint[] = [];
  const updates: Array<{ id: bigint; data: unknown }> = [];
  const relabels: Array<{ level: GeoLevel; id: bigint; name: string }> = [];
  const repo = {
    withDb: () => repo,
    findInOrg: async (_org: bigint, id: bigint) => rows.find((r) => r.id === id) ?? null,
    findManyInOrg: async (_org: bigint, ids: bigint[]) => rows.filter((r) => ids.includes(r.id)),
    findByCode: async (_org: bigint, code: string) => rows.find((r) => r.code === code) ?? null,
    findByName: async (_org: bigint, level: GeoLevel, parentId: bigint | null, name: string) =>
      rows.find((r) => r.level === level && r.parent_id === parentId && r.name_lo === name) ?? null,
    children: async (_org: bigint, parentId: bigint) => rows.filter((r) => r.parent_id === parentId),
    usage: async (): Promise<UsageCounts> => ({ projects: new Map(Object.entries(projectsByArea)), companies: new Map(), branches: new Map() }),
    relabel: async (_org: bigint, level: GeoLevel, id: bigint, name: string) => {
      relabels.push({ level, id, name });
    },
    create: async (data: { level: GeoLevel; code: string; name_lo: string }) => {
      const row = area(100n, data.level, data.code, data.name_lo);
      rows.push(row);
      return row;
    },
    update: async (id: bigint, data: unknown) => {
      updates.push({ id, data });
      return rows.find((r) => r.id === id);
    },
    delete: async (id: bigint) => {
      deleted.push(id);
    },
  };
  return { repo: repo as unknown as GeoRepository, deleted, updates, relabels };
}

const people = { lookup: async () => (id: bigint | null) => (id === null ? null : { id, name: 'ທ່ານ ແອັດມິນ' }) };
const service = (repo: GeoRepository) => new GeoService(repo, noTransaction, people);

describe('GeoService', () => {
  it('reports usage and the path of an area', async () => {
    const d = await service(fakeRepo({ '2': 2 }).repo).get(ORG, 2n);
    expect(d.usage).toEqual({ projects: 2, companies: 0, branches: 0, children: 0 });
    expect(d.in_use).toBe(true);
    expect(d.full_name).toBe('ເມືອງ ຈັນທະບູລີ, ນະຄອນຫຼວງວຽງຈັນ');
    expect(d.trail.map((t) => t.name_lo)).toEqual(['ນະຄອນຫຼວງວຽງຈັນ']);
    expect(d.updated_by_name).toBeNull();
  });

  it('flags a taken code or name for the form, never the area itself', async () => {
    const svc = service(fakeRepo().repo);
    await expect(svc.check(ORG, { level: 'DISTRICT', parent_id: 1n, code: 'd0101', name_lo: 'ຈັນທະບູລີ' })).resolves.toEqual({
      code_taken: true,
      name_taken: true,
    });
    await expect(
      svc.check(ORG, { level: 'DISTRICT', parent_id: 1n, code: 'D0101', name_lo: 'ຈັນທະບູລີ', exclude_id: 2n }),
    ).resolves.toEqual({ code_taken: false, name_taken: false });
  });

  it('rejects a duplicate code and a duplicate name under the same parent', async () => {
    const svc = service(fakeRepo().repo);
    await expect(svc.create(ORG, USER, { level: 'PROVINCE', code: 'P01', name_lo: 'ໃໝ່', name_en: 'New' })).rejects.toMatchObject({
      code: 'geo_conflict',
      details: { field: 'code' },
    });
    await expect(
      svc.create(ORG, USER, { level: 'DISTRICT', parent_id: 1n, code: 'D0150', name_lo: 'ຈັນທະບູລີ', name_en: 'X' }),
    ).rejects.toMatchObject({ code: 'geo_conflict', details: { field: 'name_lo' } });
  });

  it('needs a parent of the level right above', async () => {
    const svc = service(fakeRepo().repo);
    await expect(svc.create(ORG, USER, { level: 'VILLAGE', parent_id: 1n, code: 'V1', name_lo: 'ບ້ານ', name_en: 'Ban' })).rejects.toThrow(
      'district',
    );
    await expect(svc.create(ORG, USER, { level: 'DISTRICT', parent_id: 99n, code: 'D9', name_lo: 'ເມືອງ', name_en: 'M' })).rejects.toThrow(
      'province',
    );
  });

  it('creates a district under a province', async () => {
    const d = await service(fakeRepo().repo).create(ORG, USER, {
      level: 'DISTRICT',
      parent_id: 1n,
      code: 'D0110',
      name_lo: 'ໃໝ່',
      name_en: 'Mai',
    });
    expect(d.code).toBe('D0110');
  });

  it('refuses to delete an area in use, deletes an unused one', async () => {
    const { repo, deleted } = fakeRepo();
    const svc = service(repo);
    await expect(svc.remove(ORG, 1n)).rejects.toMatchObject({ code: 'geo_in_use', details: { reason: 'delete', children: 1 } });
    await svc.remove(ORG, 3n);
    expect(deleted).toEqual([3n]);
  });

  it('renames a used area and relabels the linked projects / companies', async () => {
    const { repo, updates, relabels } = fakeRepo({ '1': 1 });
    await service(repo).update(ORG, USER, 1n, { name_lo: 'ອື່ນ' });
    expect(updates).toEqual([{ id: 1n, data: { name_lo: 'ອື່ນ', updated_by: USER } }]);
    expect(relabels).toEqual([{ level: 'PROVINCE', id: 1n, name: 'ອື່ນ' }]);
  });

  it('blocks moving a used area to another parent, but not deactivating it', async () => {
    const { repo, updates, relabels } = fakeRepo({ '2': 1 });
    const svc = service(repo);
    await expect(svc.update(ORG, USER, 2n, { parent_id: 3n })).rejects.toMatchObject({
      code: 'geo_in_use',
      details: { reason: 'locked', field: 'parent_id' },
    });
    await svc.update(ORG, USER, 2n, { is_active: false });
    expect(updates).toEqual([{ id: 2n, data: { is_active: false, updated_by: USER } }]);
    expect(relabels).toEqual([]);
  });

  describe('resolvePlace', () => {
    const svc = service(fakeRepo().repo);

    it('returns ids with their Lao names, and a free village under a district', async () => {
      await expect(svc.resolvePlace(ORG, { province_id: 1n, district_id: 2n, village: 'ບ້ານ ໃໝ່' })).resolves.toEqual({
        province_id: 1n,
        district_id: 2n,
        village_id: null,
        province: 'ນະຄອນຫຼວງວຽງຈັນ',
        district: 'ຈັນທະບູລີ',
        village: 'ບ້ານ ໃໝ່',
      });
    });

    it('refuses a broken chain, a wrong level or a district of another province', async () => {
      await expect(svc.resolvePlace(ORG, { district_id: 2n })).rejects.toThrow('district without province');
      await expect(svc.resolvePlace(ORG, { province_id: 2n })).rejects.toThrow('Unknown province');
      await expect(svc.resolvePlace(ORG, { province_id: 3n, district_id: 2n })).rejects.toThrow('not inside');
    });

    it('refuses a deactivated area unless the record already had it', async () => {
      await expect(svc.resolvePlace(ORG, { province_id: 1n, district_id: 4n })).rejects.toThrow('no longer in use');
      await expect(svc.resolvePlace(ORG, { province_id: 1n, district_id: 4n }, { district_id: 4n })).resolves.toMatchObject({
        district: 'ເກົ່າ',
      });
    });
  });
});
