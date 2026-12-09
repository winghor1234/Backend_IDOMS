import { jest } from '@jest/globals';
import type { RoleRepository } from '@/modules/roles/role.repository';
import { RoleService } from '@/modules/roles/role.service';

// `permission` rows outlive a code that was removed from the catalog (seeding only upserts), so a
// database that predates a cleanup still holds them. The API must only speak the catalog's
// language — `validateCodes` rejects anything else on save.
const LIVE = 'platform.users.read';
const REMOVED = 'modules.attendance';

function serviceWith(repo: Partial<Record<keyof RoleRepository, unknown>>): RoleService {
  return new RoleService(repo as unknown as RoleRepository);
}

describe('RoleService · permissions the catalog no longer defines', () => {
  it('does not offer them in the permission list', async () => {
    const rows = [
      { id: 1n, code: LIVE, module: 'platform', description: null },
      { id: 2n, code: REMOVED, module: 'modules', description: null },
    ];
    const svc = serviceWith({ listPermissions: jest.fn(async () => rows) });

    const out = await svc.listPermissions();

    expect(out.map((p) => p.code)).toEqual([LIVE]);
  });

  it('does not hand them back as a role grant', async () => {
    const role = {
      id: 7n,
      organization_id: 1n,
      name: 'Custom',
      description: null,
      is_system: false,
      is_active: true,
      created_at: new Date('2026-01-01T00:00:00Z'),
      _count: { members: 2 },
      permissions: [{ permission: { code: LIVE } }, { permission: { code: REMOVED } }],
    };
    const svc = serviceWith({ findVisible: jest.fn(async () => role) });

    const view = await svc.getRole(1n, 7n);

    expect(view.permission_codes).toEqual([LIVE]);
    expect(view.member_count).toBe(2);
  });
});

describe('RoleService · deactivated roles', () => {
  const role = (is_active: boolean) => ({ id: 7n, name: 'Custom', is_active, permissions: [{ permission: { code: LIVE } }] });

  it('grants nothing while inactive — the members lose access at once', async () => {
    const svc = serviceWith({ findWithPermissions: jest.fn(async () => role(false)) });

    expect(await svc.getPermissionCodes(7n)).toEqual([]);
    expect(await svc.getEffectiveRole(7n)).toEqual({ role: { id: 7n, name: 'Custom' }, codes: [] });
  });

  it('grants its codes again once re-activated', async () => {
    const svc = serviceWith({ findWithPermissions: jest.fn(async () => role(true)) });

    expect(await svc.getPermissionCodes(7n)).toEqual([LIVE]);
  });
});

describe('RoleService · members', () => {
  it('lists who holds the role', async () => {
    const user = { id: 3n, name: 'ສົມໃຈ', email: 's@demo.test', avatar_url: null };
    const svc = serviceWith({ findVisible: jest.fn(async () => ({})), listMembers: jest.fn(async () => [{ user }]) });

    expect(await svc.listMembers(1n, 7n)).toEqual([{ user_id: 3n, name: 'ສົມໃຈ', email: 's@demo.test', avatar_url: null }]);
  });

  it('refuses a role the organization cannot see', async () => {
    const svc = serviceWith({ findVisible: jest.fn(async () => null) });

    await expect(svc.listMembers(1n, 99n)).rejects.toThrow('Role not found');
  });
});
