import type { ApprovalType, Prisma, WorkflowStatus } from '@/generated/prisma/client';
import { BaseRepository } from '@/infra/prisma';
import type { StageInput } from '@/modules/approval-workflows/workflow.rules';

const withStages = {
  stages: {
    orderBy: { position: 'asc' },
    include: {
      role: { select: { id: true, name: true } },
      assignees: { select: { user_id: true } },
    },
  },
} satisfies Prisma.ApprovalWorkflowInclude;

export type WorkflowRow = Prisma.ApprovalWorkflowGetPayload<{ include: typeof withStages }>;

/** Active, accepted members of the org — the only people a stage may be given to. */
const activeMember = (organizationId: bigint): Prisma.OrganizationMemberWhereInput => ({
  organization_id: organizationId,
  deleted_at: null,
  status: 'ACTIVE',
  accepted_at: { not: null },
  user: { deleted_at: null, status: 'ACTIVE' },
});

function stageRows(stages: readonly StageInput[]) {
  return stages.map((s, i) => ({
    position: i + 1,
    name: s.name,
    kind: s.kind,
    role_id: s.role_id,
    sla_days: s.sla_days,
    allow_return: s.allow_return,
    require_comment: s.require_comment,
    assignees: { create: s.assignee_ids.map((user_id) => ({ user_id })) },
  }));
}

export class WorkflowRepository extends BaseRepository {
  findByStatus(organizationId: bigint, type: ApprovalType, status: WorkflowStatus) {
    return this.db.approvalWorkflow.findFirst({
      where: { organization_id: organizationId, type, status },
      include: withStages,
    });
  }

  async lastVersion(organizationId: bigint, type: ApprovalType): Promise<number> {
    const r = await this.db.approvalWorkflow.aggregate({
      where: { organization_id: organizationId, type },
      _max: { version: true },
    });
    return r._max.version ?? 0;
  }

  createDraft(organizationId: bigint, type: ApprovalType, version: number, userId: bigint, stages: readonly StageInput[]) {
    return this.db.approvalWorkflow.create({
      data: {
        organization_id: organizationId,
        type,
        version,
        status: 'DRAFT',
        created_by: userId,
        updated_by: userId,
        stages: { create: stageRows(stages) },
      },
    });
  }

  /** A draft's stages are never referenced by requests, so they are simply replaced. */
  async replaceStages(workflowId: bigint, userId: bigint, stages: readonly StageInput[]) {
    await this.db.approvalWorkflowStage.deleteMany({ where: { workflow_id: workflowId } });
    return this.db.approvalWorkflow.update({
      where: { id: workflowId },
      data: { updated_by: userId, stages: { create: stageRows(stages) } },
    });
  }

  deleteDraft(workflowId: bigint) {
    return this.db.approvalWorkflow.deleteMany({ where: { id: workflowId, status: 'DRAFT' } });
  }

  /** DRAFT → PUBLISHED; 0 rows = someone else published or discarded it first. */
  async publishDraft(workflowId: bigint, userId: bigint, now: Date): Promise<boolean> {
    const r = await this.db.approvalWorkflow.updateMany({
      where: { id: workflowId, status: 'DRAFT' },
      data: { status: 'PUBLISHED', published_at: now, published_by: userId, updated_by: userId },
    });
    return r.count === 1;
  }

  /** Retire the version in use; requests already following it keep it. */
  archivePublished(organizationId: bigint, type: ApprovalType, exceptId: bigint) {
    return this.db.approvalWorkflow.updateMany({
      where: { organization_id: organizationId, type, status: 'PUBLISHED', id: { not: exceptId } },
      data: { status: 'ARCHIVED' },
    });
  }

  activeMembers(organizationId: bigint, userIds?: readonly bigint[]) {
    return this.db.organizationMember.findMany({
      where: { ...activeMember(organizationId), ...(userIds ? { user_id: { in: [...userIds] } } : {}) },
      select: { user_id: true, role_id: true, user: { select: { name: true, email: true } } },
      orderBy: { user: { name: 'asc' } },
    });
  }

  /** Active roles the org can assign: its own plus the global system roles. */
  roles(organizationId: bigint) {
    return this.db.role.findMany({
      where: {
        deleted_at: null,
        is_active: true,
        OR: [{ organization_id: organizationId }, { organization_id: null, is_system: true }],
      },
      select: { id: true, name: true },
      orderBy: [{ is_system: 'desc' }, { name: 'asc' }],
    });
  }
}

export const workflowRepository = new WorkflowRepository();
