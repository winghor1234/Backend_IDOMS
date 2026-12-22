import type { Prisma } from '@/generated/prisma/client';
import type { DataScope } from '@/common/access/data-scope';
import { obligationScope, projectScope, memberSeesBranch } from '@/common/access/scope-where';
import { BaseRepository } from '@/infra/prisma';

/** Record kinds whose `/:id` routes are guarded by the branch data scope. */
export type ScopedKind = 'company' | 'project' | 'obligation' | 'objection' | 'approval' | 'payment' | 'certificate' | 'audit' | 'complaint' | 'message' | 'import' | 'report';

const branchOfCompany = { select: { branch_id: true } } as const;

/** Finds which branch owns a record (through project → company). */
export class BranchScopeRepository extends BaseRepository {
  /** The owning branch; `undefined` = no such record (the route answers 404 itself). */
  async ownerBranch(organizationId: bigint, kind: ScopedKind, id: bigint): Promise<bigint | null | undefined> {
    const where = { id, organization_id: organizationId };
    switch (kind) {
      case 'company': {
        const row = await this.db.company.findFirst({ where, select: { branch_id: true } });
        return row ? row.branch_id : undefined;
      }
      case 'project': {
        const row = await this.db.project.findFirst({ where, select: { company: branchOfCompany } });
        return row ? row.company.branch_id : undefined;
      }
      case 'obligation': {
        const row = await this.db.obligation.findFirst({ where, select: { project: { select: { company: branchOfCompany } } } });
        return row ? row.project.company.branch_id : undefined;
      }
      case 'objection': {
        const row = await this.db.objection.findFirst({ where, select: { obligation_id: true } });
        return row ? this.ownerBranch(organizationId, 'obligation', row.obligation_id) : undefined;
      }
      case 'payment': {
        const row = await this.db.payment.findFirst({ where, select: { company: branchOfCompany } });
        return row ? row.company.branch_id : undefined;
      }
      case 'certificate': {
        const row = await this.db.certificate.findFirst({ where, select: { project_id: true } });
        return row ? this.ownerBranch(organizationId, 'project', row.project_id) : undefined;
      }
      case 'audit': {
        const row = await this.db.audit.findFirst({ where, select: { project_id: true } });
        return row ? this.ownerBranch(organizationId, 'project', row.project_id) : undefined;
      }
      case 'complaint': {
        const row = await this.db.complaint.findFirst({ where, select: { project_id: true, branch_id: true } });
        if (!row) return undefined;
        return row.project_id ? this.ownerBranch(organizationId, 'project', row.project_id) : row.branch_id;
      }
      case 'message': {
        // a message with no business (none so far) belongs to no branch → all-branch staff only
        const row = await this.db.outboundMessage.findFirst({ where, select: { company: branchOfCompany } });
        return row ? (row.company?.branch_id ?? null) : undefined;
      }
      case 'import': {
        // an import job belongs to the branch of the person who started it
        const row = await this.db.importJob.findFirst({ where, select: { created_by: true } });
        return row ? this.memberBranch(organizationId, row.created_by) : undefined;
      }
      case 'report': {
        // a kept report file holds what its maker could see → it belongs to the maker's branch
        const row = await this.db.reportExport.findFirst({ where, select: { created_by: true } });
        return row ? this.memberBranch(organizationId, row.created_by) : undefined;
      }
      case 'approval': {
        const row = await this.db.approvalRequest.findFirst({ where, select: { entity_type: true, entity_id: true } });
        if (!row) return undefined;
        if (row.entity_type === 'project' || row.entity_type === 'obligation') {
          return this.ownerBranch(organizationId, row.entity_type, row.entity_id);
        }
        return null;
      }
    }
  }

  private async memberBranch(organizationId: bigint, userId: bigint | null): Promise<bigint | null> {
    if (userId === null) return null;
    const m = await this.db.organizationMember.findFirst({
      where: { organization_id: organizationId, user_id: userId },
      select: { branch_id: true },
    });
    return m?.branch_id ?? null;
  }

  /** Those of `userIds` whose data scope reaches `branchId` (null = a record of no branch → all-branch staff). */
  async seeing(organizationId: bigint, branchId: bigint | null, userIds: bigint[]): Promise<bigint[]> {
    if (!userIds.length) return [];
    const rows = await this.db.organizationMember.findMany({
      where: { organization_id: organizationId, user_id: { in: userIds }, ...memberSeesBranch(branchId) },
      select: { user_id: true },
    });
    return rows.map((r) => r.user_id);
  }

  /** User ids of the members placed in this branch (whose own work a provincial user sees). */
  async colleagueIds(organizationId: bigint, branchId: bigint): Promise<bigint[]> {
    const rows = await this.db.organizationMember.findMany({
      where: { organization_id: organizationId, branch_id: branchId },
      select: { user_id: true },
    });
    return rows.map((r) => r.user_id);
  }

  /** Approval requests are polymorphic (entity_type + id): limit them to the scope's projects / obligations. */
  async approvalWhere(organizationId: bigint, s: DataScope): Promise<Prisma.ApprovalRequestWhereInput> {
    if (s.all) return {};
    const org = { organization_id: organizationId };
    const [projects, obligations] = await Promise.all([
      this.db.project.findMany({ where: { ...org, ...projectScope(s) }, select: { id: true } }),
      this.db.obligation.findMany({ where: { ...org, ...obligationScope(s) }, select: { id: true } }),
    ]);
    return {
      OR: [
        { entity_type: 'project', entity_id: { in: projects.map((p) => p.id) } },
        { entity_type: 'obligation', entity_id: { in: obligations.map((o) => o.id) } },
      ],
    };
  }

  /** The branch name, for a "registered at another branch" message. */
  async branchName(organizationId: bigint, companyId: bigint): Promise<string | null> {
    const row = await this.db.company.findFirst({
      where: { id: companyId, organization_id: organizationId },
      select: { branch: { select: { name: true } } },
    });
    return row?.branch?.name ?? null;
  }
}

export const branchScopeRepository = new BranchScopeRepository();
