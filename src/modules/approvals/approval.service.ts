import type { ApprovalRequest, ApprovalStep, ApprovalType, Prisma, RequestStatus } from '@/generated/prisma/client';
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from '@/common/errors';
import { paginate, type Paginated } from '@/common/utils/pagination';
import { type ApprovalRepository, approvalRepository } from '@/modules/approvals/approval.repository';
import { DEFAULT_RULES, STEP_PERMISSIONS, type StepRule } from '@/modules/approvals/approval.rules';
import type { ListApprovalsQuery } from '@/modules/approvals/approval.schema';
import type { ApprovalRequestView } from '@/modules/approvals/approval.types';

type RequestWithSteps = ApprovalRequest & { steps: ApprovalStep[] };

export type Decision = 'APPROVE' | 'RETURN';

/** What a decision did — the caller moves its own entity (project, obligation …) accordingly. */
export type DecisionOutcome = 'ADVANCED' | 'APPROVED' | 'RETURNED';

export interface DecideInput {
  organizationId: bigint;
  actorId: bigint;
  /** The actor's permission codes (from `permissionCodesOf(req)`). */
  permissions: readonly string[];
  decision: Decision;
  comment?: string | null;
}

/**
 * Pure rule check for one decision on a PENDING request. Exported for unit tests.
 *
 * - the actor must hold the permission of the CURRENT step's role;
 * - segregation of duties: nobody decides a request they submitted, or two steps of one request;
 * - returning (sending back) always needs a reason.
 */
export function assertCanDecide(req: RequestWithSteps, input: DecideInput): ApprovalStep {
  if (req.status !== 'PENDING') throw new ConflictError('This request has already been decided');
  const step = req.steps.find((s) => s.step_no === req.current_step);
  if (!step) throw new ConflictError('This request has no open step');

  const needed = STEP_PERMISSIONS[req.type]?.[step.role];
  if (!needed || !input.permissions.includes(needed)) {
    throw new ForbiddenError(`Permission denied: ${needed ?? step.role}`);
  }
  if (req.submitted_by === input.actorId) {
    throw new ForbiddenError('You cannot decide a request you submitted');
  }
  if (req.steps.some((s) => s.step_no !== step.step_no && s.actor_id === input.actorId && s.decision)) {
    throw new ForbiddenError('You already decided another step of this request');
  }
  if (input.decision === 'RETURN' && !input.comment?.trim()) {
    throw new BadRequestError('A reason is required when sending back');
  }
  return step;
}

function toView(r: RequestWithSteps, extra?: { title?: string; ref?: string }): ApprovalRequestView {
  return {
    id: r.id,
    type: r.type,
    entity_type: r.entity_type,
    entity_id: r.entity_id,
    status: r.status,
    current_step: r.current_step,
    submitted_by: r.submitted_by,
    submitted_at: r.submitted_at.toISOString(),
    completed_at: r.completed_at?.toISOString() ?? null,
    title: extra?.title ?? null,
    ref: extra?.ref ?? null,
    steps: r.steps.map((s) => ({
      step_no: s.step_no,
      role: s.role,
      department: s.department,
      decision: s.decision,
      actor_id: s.actor_id,
      comment: s.comment,
      decided_at: s.decided_at?.toISOString() ?? null,
    })),
  };
}

/**
 * The shared approval workflow (proposer → reviewer → approver). Owners of an entity call
 * `start` on submit and `decide` on approve/return — inside THEIR transaction — and move their
 * own entity's status from the returned outcome. This service never touches the entity.
 */
export class ApprovalService {
  constructor(private readonly repo: ApprovalRepository = approvalRepository) {}

  private async stepsFor(organizationId: bigint, type: ApprovalType, repo: ApprovalRepository): Promise<StepRule[]> {
    const custom = await repo.rulesFor(organizationId, type);
    const steps = custom.length ? custom : DEFAULT_RULES[type];
    if (!steps?.length) throw new Error(`No approval rules for ${type}`);
    return steps;
  }

  async start(
    tx: Prisma.TransactionClient,
    input: { organizationId: bigint; type: ApprovalType; entityType: string; entityId: bigint; submittedBy: bigint },
  ): Promise<RequestWithSteps> {
    const repo = this.repo.withDb(tx);
    if (await repo.findPendingForEntity(input.organizationId, input.entityType, input.entityId)) {
      throw new ConflictError('This record is already waiting for approval');
    }
    const steps = await this.stepsFor(input.organizationId, input.type, repo);
    return repo.create({ ...input, steps, now: new Date() });
  }

  /** Decide the open step of the PENDING request on an entity. */
  async decideForEntity(
    tx: Prisma.TransactionClient,
    entityType: string,
    entityId: bigint,
    input: DecideInput,
  ): Promise<{ outcome: DecisionOutcome; request: RequestWithSteps }> {
    const repo = this.repo.withDb(tx);
    const req = await repo.findPendingForEntity(input.organizationId, entityType, entityId);
    if (!req) throw new ConflictError('This record is not waiting for approval');

    const step = assertCanDecide(req, input);
    const now = new Date();
    const comment = input.comment?.trim() || null;
    const isLast = step.step_no === Math.max(...req.steps.map((s) => s.step_no));

    if (input.decision === 'RETURN') {
      await repo.decideStep(req.id, step.step_no, { decision: 'RETURNED', actorId: input.actorId, comment, now });
      const request = await repo.updateRequest(req.id, { status: 'RETURNED', completed_at: now });
      return { outcome: 'RETURNED', request };
    }

    await repo.decideStep(req.id, step.step_no, { decision: 'APPROVED', actorId: input.actorId, comment, now });
    if (isLast) {
      const request = await repo.updateRequest(req.id, { status: 'APPROVED', completed_at: now });
      return { outcome: 'APPROVED', request };
    }
    const request = await repo.updateRequest(req.id, { current_step: step.step_no + 1 });
    return { outcome: 'ADVANCED', request };
  }

  async historyForEntity(organizationId: bigint, entityType: string, entityId: bigint): Promise<ApprovalRequestView[]> {
    const rows = await this.repo.historyForEntity(organizationId, entityType, entityId);
    return rows.map((r) => toView(r));
  }

  async list(organizationId: bigint, query: ListApprovalsQuery): Promise<Paginated<ApprovalRequestView>> {
    const [rows, total] = await this.repo.list(organizationId, query);
    const labels = await this.repo.labelsFor(organizationId, rows);
    return paginate(
      rows.map((r) => toView(r, labels.get(`${r.entity_type}:${r.entity_id}`))),
      total,
      query,
    );
  }

  async get(organizationId: bigint, id: bigint): Promise<ApprovalRequestView> {
    const r = await this.repo.findInOrg(organizationId, id);
    if (!r) throw new NotFoundError('Approval request not found');
    const labels = await this.repo.labelsFor(organizationId, [r]);
    return toView(r, labels.get(`${r.entity_type}:${r.entity_id}`));
  }
}

export const approvalService = new ApprovalService();

export type { RequestStatus };
