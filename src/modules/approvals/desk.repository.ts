import type { ApprovalType, Prisma, RequestStatus } from '@/generated/prisma/client';
import { BaseRepository } from '@/infra/prisma';

export interface HistoryFilter {
  type?: ApprovalType;
  result?: RequestStatus;
  from?: Date;
  to?: Date;
  /** Only requests on these obligations (the search); undefined = all. */
  obligationIds?: bigint[];
  limit: number;
  offset: number;
}

const historyRequest = {
  request: { select: { id: true, type: true, entity_type: true, entity_id: true, organization_id: true } },
} satisfies Prisma.ApprovalStepInclude;

export type HistoryRow = Prisma.ApprovalStepGetPayload<{ include: typeof historyRequest }>;

/** Actions that carry the submitter's own words when a request starts. */
const SUBMIT_ACTIONS = ['SUBMIT', 'REQUEST_ESCALATION', 'FILE_OBJECTION'];

/**
 * Reads for the approval desk (queue, detail, history). The detail reads the obligation behind a
 * request directly, as `labelsFor` does: every request type with a decision is an obligation's.
 */
export class DeskRepository extends BaseRepository {
  async obligationIdsMatching(organizationId: bigint, q: string): Promise<bigint[]> {
    const rows = await this.db.obligation.findMany({
      where: {
        organization_id: organizationId,
        OR: [
          { code: { contains: q, mode: 'insensitive' } },
          { project: { company: { name: { contains: q, mode: 'insensitive' } } } },
          { project: { company: { tin: { contains: q } } } },
        ],
      },
      select: { id: true },
      take: 500,
    });
    return rows.map((r) => r.id);
  }

  /** One row per decision taken (the submission itself, step 1, is not a decision). */
  history(organizationId: bigint, f: HistoryFilter) {
    const where: Prisma.ApprovalStepWhereInput = {
      step_no: { gt: 1 },
      decision: f.result ? f.result : { in: ['APPROVED', 'RETURNED', 'REJECTED'] },
      ...(f.from || f.to ? { decided_at: { ...(f.from ? { gte: f.from } : {}), ...(f.to ? { lt: f.to } : {}) } } : {}),
      request: {
        organization_id: organizationId,
        ...(f.type ? { type: f.type } : {}),
        ...(f.obligationIds ? { entity_type: 'obligation', entity_id: { in: f.obligationIds } } : {}),
      },
    };
    return Promise.all([
      this.db.approvalStep.findMany({
        where,
        include: historyRequest,
        orderBy: { decided_at: 'desc' },
        take: f.limit,
        skip: f.offset,
      }),
      this.db.approvalStep.count({ where }),
    ]);
  }

  comments(requestId: bigint) {
    return this.db.approvalComment.findMany({ where: { request_id: requestId }, orderBy: { created_at: 'asc' } });
  }

  addComment(organizationId: bigint, requestId: bigint, authorId: bigint, body: string) {
    return this.db.approvalComment.create({
      data: { organization_id: organizationId, request_id: requestId, author_id: authorId, body },
    });
  }

  obligation(organizationId: bigint, id: bigint) {
    return this.db.obligation.findFirst({
      where: { id, organization_id: organizationId },
      select: {
        id: true,
        code: true,
        status: true,
        amount: true,
        balance: true,
        paid_total: true,
        due_date: true,
        period_start: true,
        period_end: true,
        obligation_type: { select: { name: true } },
        project: { select: { id: true, code: true, name: true, company: { select: { name: true, tin: true } } } },
      },
    });
  }

  /** PROJECT_REGISTER requests: what the decider checks before the business goes live. */
  project(organizationId: bigint, id: bigint) {
    return this.db.project.findFirst({
      where: { id, organization_id: organizationId, deleted_at: null },
      select: {
        id: true,
        code: true,
        name: true,
        status: true,
        sector: true,
        province: true,
        district: true,
        village: true,
        company: { select: { name: true, tin: true } },
        licenses: {
          where: { deleted_at: null, type: 'BUSINESS_LICENSE' },
          select: { expiry_date: true },
          take: 1,
        },
        schedules: {
          where: { deleted_at: null },
          orderBy: { id: 'asc' },
          select: { frequency: true, amount: true },
          take: 1,
        },
      },
    });
  }

  /** The objection a request decides: the one filed last on the obligation before the request. */
  objection(obligationId: bigint, submittedAt: Date) {
    return this.db.objection.findFirst({
      where: { obligation_id: obligationId, created_at: { lte: new Date(submittedAt.getTime() + 5_000) } },
      orderBy: { created_at: 'desc' },
      select: { type: true, reason: true, requested_amount: true, new_due_date: true, status: true },
    });
  }

  /** The note the submitter wrote with the request (same transaction, so within seconds). */
  async submitNote(obligationId: bigint, submittedAt: Date): Promise<string | null> {
    const row = await this.db.obligationStatusHistory.findFirst({
      where: {
        obligation_id: obligationId,
        action: { in: SUBMIT_ACTIONS },
        created_at: { lte: new Date(submittedAt.getTime() + 5_000) },
      },
      orderBy: { created_at: 'desc' },
      select: { note: true },
    });
    return row?.note ?? null;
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

export const deskRepository = new DeskRepository();
