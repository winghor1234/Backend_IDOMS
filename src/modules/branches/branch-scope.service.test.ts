import { ALL_BRANCHES } from '@/common/access/data-scope';
import type { BranchScopeRepository } from '@/modules/branches/branch-scope.repository';
import { BranchScopeService } from '@/modules/branches/branch-scope.service';

const ORG = 1n;
const own = { all: false, branchId: 3n } as const;
/** Record id → owning branch; a missing id = no such record. */
const owners = new Map<bigint, bigint | null>([
  [10n, 3n],
  [11n, 4n],
  [12n, null],
]);
const repo = { ownerBranch: async (_o: bigint, _k: string, id: bigint) => owners.get(id) } as unknown as BranchScopeRepository;
const service = new BranchScopeService(repo);

describe('BranchScopeService', () => {
  it('answers 404 for a record of another branch, or one with no branch', async () => {
    await expect(service.assertIn(ORG, own, 'obligation', 10n)).resolves.toBeUndefined();
    await expect(service.assertIn(ORG, own, 'obligation', 11n)).rejects.toMatchObject({ statusCode: 404 });
    await expect(service.assertIn(ORG, own, 'obligation', 12n)).rejects.toMatchObject({ statusCode: 404 });
  });

  it('leaves a missing record to the route and lets all-branch users through', async () => {
    await expect(service.assertIn(ORG, own, 'project', 99n)).resolves.toBeUndefined();
    await expect(service.assertIn(ORG, ALL_BRANCHES, 'project', 11n)).resolves.toBeUndefined();
    expect(await service.isIn(ORG, own, 'project', 99n)).toBe(false);
  });
});
