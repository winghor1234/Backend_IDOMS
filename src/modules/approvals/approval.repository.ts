import type { ApprovalType, Prisma, RequestStatus } from '@/generated/prisma/client';
import { BaseRepository } from '@/infra/prisma';
import type { StepRule } from '@/modules/approvals/approval.rules';

const withSteps = { steps: { orderBy: { step_no: 'asc' } } } as const;

export class ApprovalRepository extends BaseRepository {
  rulesFor(organizationId: bigint, type: ApprovalType) {
    return this.db.approvalRule.findMany({
      where: { organization_id: organizationId, type },
      orderBy: { step_no: 'asc' },
      select: { step_no: true, role: true, department: true },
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
    steps: StepRule[];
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
        current_step: 2,
        steps: {
          create: input.steps.map((s) => ({
            step_no: s.step_no,
            role: s.role,
            department: s.department,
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

  updateRequest(id: bigint, data: Prisma.ApprovalRequestUpdateInput) {
    return this.db.approvalRequest.update({ where: { id }, data, include: withSteps });
  }

  list(organizationId: bigint, opts: { status?: RequestStatus; type?: ApprovalType; limit: number; offset: number }) {
    const where: Prisma.ApprovalRequestWhereInput = {
      organization_id: organizationId,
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

  /** Display labels for the queue. One query per entity type present on the page. */
  async labelsFor(organizationId: bigint, refs: Array<{ entity_type: string; entity_id: bigint }>) {
    const labels = new Map<string, { title: string; ref: string }>();
    const projectIds = refs.filter((r) => r.entity_type === 'project').map((r) => r.entity_id);
    if (projectIds.length) {
      const rows = await this.db.project.findMany({
        where: { organization_id: organizationId, id: { in: projectIds } },
        select: { id: true, code: true, name: true, company: { select: { name: true } } },
      });
      for (const p of rows) labels.set(`project:${p.id}`, { title: p.company.name, ref: `${p.code} · ${p.name}` });
    }
    const obligationIds = refs.filter((r) => r.entity_type === 'obligation').map((r) => r.entity_id);
    if (obligationIds.length) {
      const rows = await this.db.obligation.findMany({
        where: { organization_id: organizationId, id: { in: obligationIds } },
        select: {
          id: true,
          code: true,
          obligation_type: { select: { name: true } },
          project: { select: { company: { select: { name: true } } } },
        },
      });
      for (const o of rows) {
        labels.set(`obligation:${o.id}`, { title: o.project.company.name, ref: `${o.code} · ${o.obligation_type.name}` });
      }
    }
    return labels;
  }

  userNames(ids: bigint[]) {
    if (!ids.length) return Promise.resolve([]);
    return this.db.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, email: true } });
  }
}

export const approvalRepository = new ApprovalRepository();
