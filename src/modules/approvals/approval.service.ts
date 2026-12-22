import type { ApprovalType, Department, Prisma, RequestStatus, StepRole } from '@/generated/prisma/client';
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from '@/common/errors';
import { paginate, type Paginated } from '@/common/utils/pagination';
import { type ActorLookup, actorNames } from '@/common/people/actor-name.repository';
import {
  type ApprovalRepository,
  approvalRepository,
  type EntityLabel,
  type RequestWithSteps,
  type StepWithStage,
} from '@/modules/approvals/approval.repository';
import { DEFAULT_RULES, STEP_PERMISSIONS } from '@/modules/approvals/approval.rules';
import type { ListApprovalsQuery } from '@/modules/approvals/approval.schema';
import type { ApprovalRequestView } from '@/modules/approvals/approval.types';
import { builtinSteps, dueAt, type NewStep, stepRoleOf, stepsFromStages } from '@/modules/approvals/approval.steps';

export interface FirstStep {
  name: string | null;
  role: StepRole;
  department: Department | null;
  sla_days: number | null;
  assignee_ids: bigint[];
}

/** RETURN = send back for correction (the submitter fixes and resubmits); REJECT = close the request. */
export type Decision = 'APPROVE' | 'RETURN' | 'REJECT';

/** What a decision did — the caller moves its own entity (project, obligation …) accordingly. */
export type DecisionOutcome = 'ADVANCED' | 'APPROVED' | 'RETURNED' | 'REJECTED';

export interface DecideInput {
  organizationId: bigint;
  actorId: bigint;
  /** The actor's permission codes (from `permissionCodesOf(req)`). */
  permissions: readonly string[];
  decision: Decision;
  comment?: string | null;
}

/** A request as the rule check needs it (steps may come without their stage in tests). */
type DecidableRequest = Omit<RequestWithSteps, 'steps'> & {
  steps: Array<Omit<StepWithStage, 'stage'> & { stage?: StepWithStage['stage'] }>;
};

/**
 * Pure rule check for one decision on a PENDING request. Exported for unit tests.
 *
 * - who decides: on a workflow step, one of the stage's assignees; on the built-in chain, anyone
 *   holding the permission of the step's role;
 * - segregation of duties: nobody decides a request they submitted, or two steps of one request;
 * - returning (sending back) needs a reason, and only where the stage allows it; rejecting
 *   always needs a reason and is possible on every step;
 * - a stage may require a comment to approve.
 */
export function assertCanDecide(req: DecidableRequest, input: DecideInput) {
  if (req.status !== 'PENDING') throw new ConflictError('This request has already been decided');
  const step = req.steps.find((s) => s.step_no === req.current_step);
  if (!step) throw new ConflictError('This request has no open step');
  const stage = step.stage ?? null;

  if (stage) {
    if (!stage.assignees.some((a) => a.user_id === input.actorId)) {
      throw new ForbiddenError('You are not assigned to this approval step');
    }
  } else {
    const needed = STEP_PERMISSIONS[req.type]?.[step.role];
    if (!needed || !input.permissions.includes(needed)) {
      throw new ForbiddenError(`Permission denied: ${needed ?? step.role}`);
    }
  }
  if (req.submitted_by === input.actorId) {
    throw new ForbiddenError('You cannot decide a request you submitted');
  }
  if (req.steps.some((s) => s.step_no !== step.step_no && s.actor_id === input.actorId && s.decision)) {
    throw new ForbiddenError('You already decided another step of this request');
  }
  const comment = input.comment?.trim();
  if (input.decision === 'RETURN') {
    if (stage && !stage.allow_return) throw new BadRequestError('This step cannot be sent back');
    if (!comment) throw new BadRequestError('A reason is required when sending back');
  }
  if (input.decision === 'REJECT' && !comment) throw new BadRequestError('A reason is required to reject');
  if (input.decision === 'APPROVE' && stage?.require_comment && !comment) {
    throw new BadRequestError('A comment is required to approve this step');
  }
  return step;
}

/** Everyone a request view names: the submitter, deciders and assignees. */
export function peopleOf(rows: readonly RequestWithSteps[]): bigint[] {
  return rows
    .flatMap((r) => [
      r.submitted_by,
      ...r.steps.flatMap((s) => [s.actor_id, ...(s.stage?.assignees.map((a) => a.user_id) ?? [])]),
    ])
    .filter((id): id is bigint => id !== null);
}

export function toRequestView(r: RequestWithSteps, label?: EntityLabel, who?: ActorLookup): ApprovalRequestView {
  const name = (id: bigint | null) => (who && id !== null ? (who(id)?.name ?? null) : null);
  return {
    id: r.id,
    type: r.type,
    entity_type: r.entity_type,
    entity_id: r.entity_id,
    status: r.status,
    current_step: r.current_step,
    submitted_by: r.submitted_by,
    submitted_by_name: name(r.submitted_by),
    submitted_at: r.submitted_at.toISOString(),
    completed_at: r.completed_at?.toISOString() ?? null,
    workflow_id: r.workflow_id,
    title: label?.title ?? null,
    ref: label?.ref ?? null,
    code: label?.code ?? null,
    company: label?.company ?? null,
    subject: label?.subject ?? null,
    // What is at stake: the issued amount, or what is still owed for a chase / waiver.
    amount: (r.type === 'OBLIGATION_ISSUE' ? label?.amount : label?.balance) ?? null,
    steps: r.steps.map((s) => ({
      step_no: s.step_no,
      role: s.role,
      department: s.department,
      name: s.name,
      kind: s.kind,
      decision: s.decision,
      actor_id: s.actor_id,
      actor_name: name(s.actor_id),
      comment: s.comment,
      decided_at: s.decided_at?.toISOString() ?? null,
      due_at: s.due_at?.toISOString() ?? null,
      sla_days: s.sla_days,
      assignee_ids: s.stage?.assignees.map((a) => a.user_id) ?? [],
      assignee_names: s.stage?.assignees.map((a) => name(a.user_id) ?? '—') ?? [],
      allow_return: s.stage?.allow_return ?? true,
      require_comment: s.stage?.require_comment ?? false,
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

  /** The published workflow of the type, else the org's `ApprovalRule` rows, else the defaults. */
  private async stepsFor(
    organizationId: bigint,
    type: ApprovalType,
    repo: ApprovalRepository,
    now: Date,
  ): Promise<{ workflowId: bigint | null; steps: NewStep[] }> {
    const workflow = await repo.publishedWorkflow(organizationId, type);
    if (workflow?.stages.length) return { workflowId: workflow.id, steps: stepsFromStages(workflow.stages, now) };
    const custom = await repo.rulesFor(organizationId, type);
    const steps = custom.length ? custom : DEFAULT_RULES[type];
    if (!steps?.length) throw new Error(`No approval rules for ${type}`);
    return { workflowId: null, steps: builtinSteps(steps, now) };
  }

  /** The first step a new request of `type` would wait on (the "send" confirmation shows it). */
  async firstStep(organizationId: bigint, type: ApprovalType): Promise<FirstStep> {
    const stage = (await this.repo.publishedWorkflow(organizationId, type))?.stages[0];
    if (stage) {
      return {
        name: stage.name,
        role: stepRoleOf(stage.kind),
        department: null,
        sla_days: stage.sla_days,
        assignee_ids: stage.assignees.map((a) => a.user_id),
      };
    }
    const { steps } = await this.stepsFor(organizationId, type, this.repo, new Date());
    const step = steps.find((s) => s.step_no === 2);
    if (!step) throw new Error(`No approval step for ${type}`);
    return { name: null, role: step.role, department: step.department, sla_days: step.sla_days ?? null, assignee_ids: [] };
  }

  async start(
    tx: Prisma.TransactionClient,
    input: { organizationId: bigint; type: ApprovalType; entityType: string; entityId: bigint; submittedBy: bigint },
  ): Promise<RequestWithSteps> {
    const repo = this.repo.withDb(tx);
    if (await repo.findPendingForEntity(input.organizationId, input.entityType, input.entityId)) {
      throw new ConflictError('This record is already waiting for approval');
    }
    const now = new Date();
    const chain = await this.stepsFor(input.organizationId, input.type, repo, now);
    return repo.create({ ...input, ...chain, now });
  }

  /** "ດຶງກັບ" — the owner takes a waiting request back before it is decided (no decision recorded). */
  async withdraw(tx: Prisma.TransactionClient, organizationId: bigint, entityType: string, entityId: bigint): Promise<void> {
    const repo = this.repo.withDb(tx);
    const req = await repo.findPendingForEntity(organizationId, entityType, entityId);
    if (!req) throw new ConflictError('This record is not waiting for approval');
    await repo.updateRequest(req.id, { status: 'CANCELLED', completed_at: new Date() });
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
    const next = req.steps.find((s) => s.step_no === step.step_no + 1);

    if (input.decision !== 'APPROVE') {
      const status = input.decision === 'RETURN' ? ('RETURNED' as const) : ('REJECTED' as const);
      await repo.decideStep(req.id, step.step_no, { decision: status, actorId: input.actorId, comment, now });
      const request = await repo.updateRequest(req.id, { status, completed_at: now });
      return { outcome: status, request };
    }

    await repo.decideStep(req.id, step.step_no, { decision: 'APPROVED', actorId: input.actorId, comment, now });
    if (!next) {
      const request = await repo.updateRequest(req.id, { status: 'APPROVED', completed_at: now });
      return { outcome: 'APPROVED', request };
    }
    if (next.sla_days) await repo.setDue(req.id, next.step_no, dueAt(now, next.sla_days));
    const request = await repo.updateRequest(req.id, { current_step: next.step_no });
    return { outcome: 'ADVANCED', request };
  }

  /** Requests with their labels and people's names, ready for the screen. */
  async views(organizationId: bigint, rows: RequestWithSteps[]): Promise<ApprovalRequestView[]> {
    const [labels, who] = await Promise.all([
      this.repo.labelsFor(organizationId, rows),
      actorNames.lookup(peopleOf(rows)),
    ]);
    return rows.map((r) => toRequestView(r, labels.get(`${r.entity_type}:${r.entity_id}`), who));
  }

  async historyForEntity(organizationId: bigint, entityType: string, entityId: bigint): Promise<ApprovalRequestView[]> {
    const rows = await this.repo.historyForEntity(organizationId, entityType, entityId);
    const who = await actorNames.lookup(peopleOf(rows));
    return rows.map((r) => toRequestView(r, undefined, who));
  }

  /** The newest request on an entity, with the reason given if it was sent back or rejected. */
  async latestForEntity(
    organizationId: bigint,
    entityType: string,
    entityId: bigint,
  ): Promise<{ request_id: bigint; status: RequestStatus; comment: string | null } | null> {
    const [r] = await this.repo.historyForEntity(organizationId, entityType, entityId);
    if (!r) return null;
    const closing = r.steps.find((s) => s.decision === r.status && (r.status === 'RETURNED' || r.status === 'REJECTED'));
    return { request_id: r.id, status: r.status, comment: closing?.comment ?? null };
  }

  async list(
    organizationId: bigint,
    scope: Prisma.ApprovalRequestWhereInput,
    query: ListApprovalsQuery,
  ): Promise<Paginated<ApprovalRequestView>> {
    const [rows, total] = await this.repo.list(organizationId, scope, query);
    return paginate(await this.views(organizationId, rows), total, query);
  }

  /** Every PENDING request (the queue filters and counts on the client). */
  /** Requests of a type still running (the workflow screen warns they keep their version). */
  countPending(organizationId: bigint, type: ApprovalType): Promise<number> {
    return this.repo.countPending(organizationId, type);
  }

  async pending(organizationId: bigint, scope: Prisma.ApprovalRequestWhereInput = {}): Promise<ApprovalRequestView[]> {
    return this.views(organizationId, await this.repo.pending(organizationId, scope));
  }

  async load(organizationId: bigint, id: bigint): Promise<RequestWithSteps> {
    const r = await this.repo.findInOrg(organizationId, id);
    if (!r) throw new NotFoundError('Approval request not found');
    return r;
  }

  async get(organizationId: bigint, id: bigint): Promise<ApprovalRequestView> {
    const [view] = await this.views(organizationId, [await this.load(organizationId, id)]);
    return view as ApprovalRequestView;
  }
}

export const approvalService = new ApprovalService();

export type { RequestStatus, RequestWithSteps };
