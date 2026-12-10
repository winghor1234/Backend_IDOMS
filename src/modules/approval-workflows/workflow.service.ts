import { AuditAction } from '@/generated/prisma/client';
import { AUDIT_ENTITY, recordAudit } from '@/common/audit';
import { BadRequestError, ConflictError, WorkflowNotReadyError } from '@/common/errors';
import { isUniqueViolation } from '@/common/errors/trashed-conflict';
import { actorNames, type ActorLookup } from '@/common/people/actor-name.repository';
import { withTransaction } from '@/infra/prisma';
import { DEFAULT_RULES } from '@/modules/approvals/approval.rules';
import { approvalService } from '@/modules/approvals/approval.service';
import { type WorkflowRepository, type WorkflowRow, workflowRepository } from '@/modules/approval-workflows/workflow.repository';
import { normalizeStage, publishProblems, type StageInput, type WorkflowType } from '@/modules/approval-workflows/workflow.rules';
import type { SaveDraftInput } from '@/modules/approval-workflows/workflow.schema';
import type { WorkflowOptions, WorkflowOverview, WorkflowVersionView } from '@/modules/approval-workflows/workflow.types';

function stagesOf(w: WorkflowRow): StageInput[] {
  return w.stages.map((s) => ({
    name: s.name,
    kind: s.kind,
    role_id: s.role_id,
    sla_days: s.sla_days,
    allow_return: s.allow_return,
    require_comment: s.require_comment,
    assignee_ids: s.assignees.map((a) => a.user_id),
  }));
}

function toView(w: WorkflowRow, who: ActorLookup, active: ReadonlySet<bigint>): WorkflowVersionView {
  return {
    id: w.id,
    version: w.version,
    status: w.status,
    published_at: w.published_at?.toISOString() ?? null,
    published_by: who(w.published_by),
    updated_at: w.updated_at.toISOString(),
    updated_by: who(w.updated_by),
    stages: w.stages.map((s) => ({
      position: s.position,
      name: s.name,
      kind: s.kind,
      role: s.role,
      sla_days: s.sla_days,
      allow_return: s.allow_return,
      require_comment: s.require_comment,
      assignees: s.assignees.map((a) => ({
        id: a.user_id,
        name: who(a.user_id)?.name ?? '—',
        active: active.has(a.user_id),
      })),
    })),
  };
}

/**
 * ຂັ້ນຕອນອະນຸມັດ — versioned approval workflows per request type. An administrator edits a
 * DRAFT (a whole stage list) and publishes it; the previous version is archived but requests
 * that started on it keep following it (`ApprovalRequest.workflow_id`).
 */
export class WorkflowService {
  constructor(private readonly repo: WorkflowRepository = workflowRepository) {}

  async overview(organizationId: bigint, type: WorkflowType): Promise<WorkflowOverview> {
    const [published, draft, pending] = await Promise.all([
      this.repo.findByStatus(organizationId, type, 'PUBLISHED'),
      this.repo.findByStatus(organizationId, type, 'DRAFT'),
      approvalService.countPending(organizationId, type),
    ]);
    const rows = [published, draft].filter((w): w is WorkflowRow => w !== null);
    const people = rows.flatMap((w) => w.stages.flatMap((s) => s.assignees.map((a) => a.user_id)));
    const [who, members] = await Promise.all([
      actorNames.lookup([...people, ...rows.flatMap((w) => [w.published_by, w.updated_by])]),
      people.length ? this.repo.activeMembers(organizationId, people) : Promise.resolve([]),
    ]);
    const active = new Set(members.map((m) => m.user_id));
    return {
      type,
      published: published ? toView(published, who, active) : null,
      draft: draft ? toView(draft, who, active) : null,
      builtin: (DEFAULT_RULES[type] ?? [])
        .filter((s) => s.role !== 'PROPOSER')
        .map(({ step_no, role, department }) => ({ step_no, role, department })),
      pending_requests: pending,
    };
  }

  async options(organizationId: bigint): Promise<WorkflowOptions> {
    const [roles, members] = await Promise.all([this.repo.roles(organizationId), this.repo.activeMembers(organizationId)]);
    return {
      roles,
      people: members.map((m) => ({ id: m.user_id, name: m.user.name || m.user.email || '—', role_id: m.role_id })),
    };
  }

  /** Every role must be assignable and every person an active member of the org. */
  private async assertUsable(organizationId: bigint, stages: readonly StageInput[]): Promise<void> {
    const roleIds = new Set((await this.repo.roles(organizationId)).map((r) => r.id));
    if (stages.some((s) => s.role_id !== null && !roleIds.has(s.role_id))) {
      throw new BadRequestError('A stage uses a role that does not exist or is inactive');
    }
    const people = [...new Set(stages.flatMap((s) => s.assignee_ids))];
    const active = await this.repo.activeMembers(organizationId, people);
    if (active.length !== people.length) {
      throw new BadRequestError('Only active members can be responsible for a stage');
    }
  }

  /** "ບັນທຶກຮ່າງ" — create the next version as a draft, or replace the draft's stages. */
  async saveDraft(organizationId: bigint, userId: bigint, type: WorkflowType, input: SaveDraftInput): Promise<WorkflowOverview> {
    const stages = input.stages.map((s) => normalizeStage({ ...s, role_id: s.role_id ?? null }));
    await this.assertUsable(organizationId, stages);
    try {
      await withTransaction(async (tx) => {
        const repo = this.repo.withDb(tx);
        const draft = await repo.findByStatus(organizationId, type, 'DRAFT');
        if (draft) await repo.replaceStages(draft.id, userId, stages);
        else await repo.createDraft(organizationId, type, (await repo.lastVersion(organizationId, type)) + 1, userId, stages);
      });
    } catch (err) {
      if (isUniqueViolation(err)) throw new ConflictError('Someone else is editing this workflow — reload and try again');
      throw err;
    }
    return this.overview(organizationId, type);
  }

  /** "ຍົກເລີກຮ່າງ" — drop the draft; the published version stays as it is. */
  async discardDraft(organizationId: bigint, type: WorkflowType): Promise<WorkflowOverview> {
    const draft = await this.repo.findByStatus(organizationId, type, 'DRAFT');
    if (draft) await this.repo.deleteDraft(draft.id);
    return this.overview(organizationId, type);
  }

  /** "ເຜີຍແຜ່" — the draft becomes the version new requests follow. */
  async publish(organizationId: bigint, userId: bigint, type: WorkflowType): Promise<WorkflowOverview> {
    const published = await withTransaction(async (tx) => {
      const repo = this.repo.withDb(tx);
      const draft = await repo.findByStatus(organizationId, type, 'DRAFT');
      if (!draft) throw new ConflictError('There is no draft to publish');

      // People who left since the draft was saved no longer count as deciders.
      const stages = stagesOf(draft);
      const active = new Set(
        (await repo.activeMembers(organizationId, stages.flatMap((s) => s.assignee_ids))).map((m) => m.user_id),
      );
      const problems = publishProblems(stages.map((s) => ({ ...s, assignee_ids: s.assignee_ids.filter((id) => active.has(id)) })));
      if (problems.length) throw new WorkflowNotReadyError({ problems });

      if (!(await repo.publishDraft(draft.id, userId, new Date()))) {
        throw new ConflictError('This draft was already published or discarded');
      }
      await repo.archivePublished(organizationId, type, draft.id);
      return draft;
    });
    recordAudit({
      action: AuditAction.UPDATE,
      entityType: AUDIT_ENTITY.APPROVAL_WORKFLOW,
      entityId: published.id,
      entityLabel: `${type} v${published.version}`,
      after: { status: 'PUBLISHED', stages: published.stages.length },
    });
    return this.overview(organizationId, type);
  }
}

export const workflowService = new WorkflowService();
