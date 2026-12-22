import type { Prisma } from '@/generated/prisma/client';
import { type DataScope, inScope } from '@/common/access/data-scope';
import { NotFoundError } from '@/common/errors';
import {
  type BranchScopeRepository,
  branchScopeRepository,
  type ScopedKind,
} from '@/modules/branches/branch-scope.repository';

/** The branch data scope applied to single records (`common/access/data-scope.ts`). */
export class BranchScopeService {
  constructor(private readonly repo: BranchScopeRepository = branchScopeRepository) {}

  /** A record of another branch answers 404, as if it did not exist. */
  async assertIn(organizationId: bigint, scope: DataScope, kind: ScopedKind, id: bigint): Promise<void> {
    if (scope.all) return;
    const owner = await this.repo.ownerBranch(organizationId, kind, id);
    if (owner !== undefined && !inScope(scope, owner)) throw new NotFoundError('Not found');
  }

  async isIn(organizationId: bigint, scope: DataScope, kind: ScopedKind, id: bigint): Promise<boolean> {
    if (scope.all) return true;
    const owner = await this.repo.ownerBranch(organizationId, kind, id);
    return owner !== undefined && inScope(scope, owner);
  }

  approvalWhere(organizationId: bigint, scope: DataScope): Promise<Prisma.ApprovalRequestWhereInput> {
    return this.repo.approvalWhere(organizationId, scope);
  }

  /** Records kept by the person who made them (import jobs): all-branch users see everyone's → undefined. */
  async colleagueIds(organizationId: bigint, scope: DataScope): Promise<bigint[] | undefined> {
    return scope.all ? undefined : this.repo.colleagueIds(organizationId, scope.branchId);
  }

  /** In-app notes: keep only the people who can open the record (another branch's staff would get a 404). */
  async whoSees(organizationId: bigint, kind: ScopedKind, id: bigint, userIds: bigint[]): Promise<bigint[]> {
    const owner = await this.repo.ownerBranch(organizationId, kind, id);
    return owner === undefined ? [] : this.repo.seeing(organizationId, owner, userIds);
  }

  branchNameOfCompany(organizationId: bigint, companyId: bigint): Promise<string | null> {
    return this.repo.branchName(organizationId, companyId);
  }
}

export const branchScopeService = new BranchScopeService();
