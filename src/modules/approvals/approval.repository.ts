import type { ApprovalType, Prisma, RequestStatus } from '@/generated/prisma/client';
import { BaseRepository } from '@/infra/prisma';
import type { NewStep } from '@/modules/approvals/approval.steps';

/** Steps in order, each with the rules of the workflow stage it came from (null = built-in chain). */
const withSteps = {
  steps: {
    orderBy: { step_no: 'asc' },
    include: {
      stage: {
        select: { sla_days: true, allow_return: true, require_comment: true, assignees: { select: { user_id: true } } },
      },
    },
  },
} satisfies Prisma.ApprovalRequestInclude;

export type RequestWithSteps = Prisma.ApprovalRequestGetPayload<{ include: typeof withSteps }>;
export type StepWithStage = RequestWithSteps['steps'][number];

/** What the queue shows about the record behind a request. */
export interface EntityLabel {
  title: string;
  ref: string;
  code: string;
  company: string;
  subject: string;
  amount: bigint | null;
  balance: bigint | null;
}

export class ApprovalRepository extends BaseRepository {
  rulesFor(organizationId: bigint, type: ApprovalType) {
    return this.db.approvalRule.findMany({
      where: { organization_id: organizationId, type },
      orderBy: { step_no: 'asc' },
      select: { step_no: true, role: true, department: true, sla_days: true },
    });
  }

  /** The version new requests of a type follow, with its stages in order. */
  publishedWorkflow(organizationId: bigint, type: ApprovalType) {
    return this.db.approvalWorkflow.findFirst({
      where: { organization_id: organizationId, type, status: 'PUBLISHED' },
      select: {
        id: true,
        stages: {
          orderBy: { position: 'asc' },
          select: { id: true, name: true, kind: true, sla_days: true, assignees: { select: { user_id: true } } },
        },
      },
    });
  }

  findPendingForEntity(organizationId: bigint, entityType: string, entityId: bigint) {
    return this.db.approvalRequest.findFirst({
      where: { organization_id: organizationId, entity_type: entityType, entity_id: entityId, status: 'PENDING' },
      include: withSteps,
    });
  }

  historyForEntity(organizationId: bigint, entityType: string, entityId: bigint) {
    return this.db.approvalRequest.findMany({
      where: { organization_id: organizationId, entity_type: entityType, entity_id: entityId },
      orderBy: { submitted_at: 'desc' },
      include: withSteps,
    });
  }

  findInOrg(organizationId: bigint, id: bigint) {
    return this.db.approvalRequest.findFirst({ where: { id, organization_id: organizationId }, include: withSteps });
  }

  create(input: {
    organizationId: bigint;
    type: ApprovalType;
    entityType: string;
    entityId: bigint;
    submittedBy: bigint;
    workflowId: bigint | null;
    steps: NewStep[];
    now: Date;
  }) {
    return this.db.approvalRequest.create({
      data: {
        organization_id: input.organizationId,
        type: input.type,
        entity_type: input.entityType,
        entity_id: input.entityId,
        submitted_by: input.submittedBy,
        submitted_at: input.now,
        workflow_id: input.workflowId,
        current_step: 2,
        steps: {
          create: input.steps.map((s) => ({
            step_no: s.step_no,
            role: s.role,
            department: s.department,
            stage_id: s.stage_id ?? null,
            name: s.name ?? null,
            kind: s.kind ?? null,
            sla_days: s.sla_days ?? null,
            due_at: s.due_at ?? null,
            // Step 1 (PROPOSER) is the submission itself.
            ...(s.step_no === 1
              ? { decision: 'APPROVED' as const, actor_id: input.submittedBy, decided_at: input.now }
              : {}),
          })),
        },
      },
      include: withSteps,
    });
  }

  decideStep(requestId: bigint, stepNo: number, data: { decision: RequestStatus; actorId: bigint; comment: string | null; now: Date }) {
    return this.db.approvalStep.update({
      where: { request_id_step_no: { request_id: requestId, step_no: stepNo } },
      data: { decision: data.decision, actor_id: data.actorId, comment: data.comment, decided_at: data.now },
    });
  }

  /** Start the SLA clock of a step that has just opened. */
  setDue(requestId: bigint, stepNo: number, dueAt: Date) {
    return this.db.approvalStep.update({
      where: { request_id_step_no: { request_id: requestId, step_no: stepNo } },
      data: { due_at: dueAt },
    });
  }

  updateRequest(id: bigint, data: Prisma.ApprovalRequestUpdateInput) {
    return this.db.approvalRequest.update({ where: { id }, data, include: withSteps });
  }

  /** `scope` = the branch data scope's filter (`branchScopeService.approvalWhere`). */
  list(
    organizationId: bigint,
    scope: Prisma.ApprovalRequestWhereInput,
    opts: { status?: RequestStatus; type?: ApprovalType; limit: number; offset: number },
  ) {
    const where: Prisma.ApprovalRequestWhereInput = {
      organization_id: organizationId,
      ...scope,
      ...(opts.status ? { status: opts.status } : {}),
      ...(opts.type ? { type: opts.type } : {}),
    };
    return Promise.all([
      this.db.approvalRequest.findMany({
        where,
        orderBy: { submitted_at: opts.status === 'PENDING' ? 'asc' : 'desc' },
        take: opts.limit,
        skip: opts.offset,
        include: withSteps,
      }),
      this.db.approvalRequest.count({ where }),
    ]);
  }

  /** Every request still waiting, oldest first (an org has tens, not thousands). */
  countPending(organizationId: bigint, type: ApprovalType) {
    return this.db.approvalRequest.count({ where: { organization_id: organizationId, type, status: 'PENDING' } });
  }

  pending(organizationId: bigint, scope: Prisma.ApprovalRequestWhereInput = {}, limit = 500) {
    return this.db.approvalRequest.findMany({
      where: { organization_id: organizationId, status: 'PENDING', ...scope },
      orderBy: { submitted_at: 'asc' },
      take: limit,
      include: withSteps,
    });
  }

  /** Display labels for the queue. One query per entity type present on the page. */
  async labelsFor(organizationId: bigint, refs: Array<{ entity_type: string; entity_id: bigint }>) {
    const labels = new Map<string, EntityLabel>();
    const projectIds = refs.filter((r) => r.entity_type === 'project').map((r) => r.entity_id);
    if (projectIds.length) {
      const rows = await this.db.project.findMany({
        where: { organization_id: organizationId, id: { in: projectIds } },
        select: { id: true, code: true, name: true, company: { select: { name: true } } },
      });
      for (const p of rows) {
        labels.set(`project:${p.id}`, {
          title: p.company.name,
          ref: `${p.code} · ${p.name}`,
          code: p.code,
          company: p.company.name,
          subject: p.name,
          amount: null,
          balance: null,
        });
      }
    }
    const obligationIds = refs.filter((r) => r.entity_type === 'obligation').map((r) => r.entity_id);
    if (obligationIds.length) {
      const rows = await this.db.obligation.findMany({
        where: { organization_id: organizationId, id: { in: obligationIds } },
        select: {
          id: true,
          code: true,
          amount: true,
          balance: true,
          obligation_type: { select: { name: true } },
          project: { select: { company: { select: { name: true } } } },
        },
      });
      for (const o of rows) {
        labels.set(`obligation:${o.id}`, {
          title: o.project.company.name,
          ref: `${o.code} · ${o.obligation_type.name}`,
          code: o.code,
          company: o.project.company.name,
          subject: o.obligation_type.name,
          amount: o.amount,
          balance: o.balance,
        });
      }
    }
    return labels;
  }

  /** Active members whose (active) role grants `code` — the deciders of a built-in chain step. */
  async holdersOf(organizationId: bigint, code: string): Promise<bigint[]> {
    const rows = await this.db.organizationMember.findMany({
      where: {
        organization_id: organizationId,
        deleted_at: null,
        status: 'ACTIVE',
        accepted_at: { not: null },
        role: {
          is_active: true,
          deleted_at: null,
          permissions: { some: { deleted_at: null, permission: { code } } },
        },
      },
      select: { user_id: true },
    });
    return rows.map((r) => r.user_id);
  }
}

export const approvalRepository
 = new ApprovalRepository();
