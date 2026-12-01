import type { ObligationStatus, Prisma } from '@/generated/prisma/client';
import { BaseRepository } from '@/infra/prisma';

/** History actions that mean "this obligation was chased" (ທວງແລ້ວ). */
export const CHASE_ACTIONS = ['COLLECT', 'REQUEST_ESCALATION', 'ESCALATE'];

export class ReportRepository extends BaseRepository {
  /** Every reportable obligation, with what the report groups and sums by. */
  rows(organizationId: bigint, statuses: readonly ObligationStatus[], due: { from?: Date; to?: Date }) {
    const where: Prisma.ObligationWhereInput = {
      organization_id: organizationId,
      deleted_at: null,
      status: { in: [...statuses] },
      ...(due.from || due.to ? { due_date: { ...(due.from ? { gte: due.from } : {}), ...(due.to ? { lte: due.to } : {}) } } : {}),
    };
    return this.db.obligation.findMany({
      where,
      orderBy: [{ due_date: 'asc' }, { id: 'asc' }],
      select: {
        id: true,
        code: true,
        status: true,
        amount: true,
        paid_total: true,
        balance: true,
        due_date: true,
        obligation_type: { select: { name: true } },
        project: {
          select: {
            sector: true,
            province: true,
            company: { select: { id: true, name: true, tin: true } },
          },
        },
        history: { orderBy: { created_at: 'desc' }, take: 1, select: { action: true, created_at: true } },
      },
    });
  }

  /** Which of these obligations were ever chased (COLLECT / escalation in their history). */
  async chased(ids: bigint[]): Promise<Set<string>> {
    if (!ids.length) return new Set();
    const rows = await this.db.obligationStatusHistory.findMany({
      where: { obligation_id: { in: ids }, action: { in: CHASE_ACTIONS } },
      distinct: ['obligation_id'],
      select: { obligation_id: true },
    });
    return new Set(rows.map((r) => r.obligation_id.toString()));
  }
}

export type ReportRow = Awaited<ReturnType<ReportRepository['rows']>>[number];

export const reportRepository = new ReportRepository();
