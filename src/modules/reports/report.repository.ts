import type { Prisma, ProjectStatus, ReportFormat } from '@/generated/prisma/client';
import type { DataScope } from '@/common/access/data-scope';
import { projectScope } from '@/common/access/scope-where';
import { BaseRepository } from '@/infra/prisma';
import { CHASE_ACTIONS, REPORTED } from '@/modules/reports/report.rules';
import type { ReportFilters } from '@/modules/reports/report.schema';

type Range = { from: Date; to: Date };

/** Registered businesses only: drafts and requests still under review are not reported. */
const REGISTERED: ProjectStatus[] = ['ACTIVE', 'SUSPENDED', 'CLOSED'];

const dayAfter = (d: Date) => new Date(d.getTime() + 86_400_000);

export class ReportRepository extends BaseRepository {
  projects(organizationId: bigint, scope: DataScope, f: ReportFilters) {
    const where: Prisma.ProjectWhereInput = {
      organization_id: organizationId,
      ...projectScope(scope),
      deleted_at: null,
      status: { in: REGISTERED },
      ...(f.province_id ? { province_id: f.province_id } : {}),
      ...(f.district_id ? { district_id: f.district_id } : {}),
      ...(f.sector ? { sector: f.sector } : {}),
      ...(f.q
        ? {
            OR: [
              { name: { contains: f.q, mode: 'insensitive' } },
              { code: { contains: f.q, mode: 'insensitive' } },
              { company: { name: { contains: f.q, mode: 'insensitive' } } },
              { company: { tin: { contains: f.q, mode: 'insensitive' } } },
            ],
          }
        : {}),
    };
    return this.db.project.findMany({
      where,
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      select: {
        id: true,
        code: true,
        name: true,
        sector: true,
        province: true,
        district: true,
        company: { select: { id: true, name: true, tin: true } },
      },
    });
  }

  /** Obligations due in the period whose notice is out (or settled), with their follow-up count. */
  obligations(projectIds: bigint[], range: Range) {
    return this.db.obligation.findMany({
      where: { project_id: { in: projectIds }, deleted_at: null, status: { in: [...REPORTED] }, due_date: { gte: range.from, lte: range.to } },
      select: {
        id: true,
        project_id: true,
        status: true,
        amount: true,
        paid_total: true,
        balance: true,
        due_date: true,
        _count: { select: { collection: true } },
      },
    });
  }

  /** How many chase steps (COLLECT / escalation) each obligation's history has. */
  async chaseCounts(obligationIds: bigint[]): Promise<Map<string, number>> {
    if (!obligationIds.length) return new Map();
    const rows = await this.db.obligationStatusHistory.groupBy({
      by: ['obligation_id'],
      where: { obligation_id: { in: obligationIds }, action: { in: CHASE_ACTIONS } },
      _count: { _all: true },
    });
    return new Map(rows.map((r) => [r.obligation_id.toString(), r._count._all]));
  }

  /** Money paid in the period, split by the business it went to (through its allocations). */
  allocations(projectIds: bigint[], range: Range) {
    return this.db.paymentAllocation.findMany({
      where: {
        obligation: { project_id: { in: projectIds } },
        payment: { deleted_at: null, paid_date: { gte: range.from, lte: range.to } },
      },
      select: {
        amount: true,
        obligation: { select: { project_id: true } },
        payment: { select: { status: true, paid_date: true, bank: { select: { code: true } } } },
      },
    });
  }

  /** Messages to these companies made in the period. */
  messages(companyIds: bigint[], range: Range) {
    return this.db.outboundMessage.findMany({
      where: { company_id: { in: companyIds }, created_at: { gte: range.from, lt: dayAfter(range.to) } },
      select: { company_id: true, status: true, channel: true, obligation: { select: { project_id: true } } },
    });
  }

  createExport(data: Prisma.ReportExportUncheckedCreateInput) {
    return this.db.reportExport.create({ data, omit: { content: true } });
  }

  findExport(organizationId: bigint, id: bigint) {
    return this.db.reportExport.findFirst({ where: { id, organization_id: organizationId } });
  }

  /** `by` = only files these people made (a provincial user's branch); undefined = everyone's. */
  async listExports(organizationId: bigint, by: bigint[] | undefined, q: { q?: string; format?: ReportFormat; limit: number; offset: number }) {
    const where: Prisma.ReportExportWhereInput = {
      organization_id: organizationId,
      ...(by ? { created_by: { in: by } } : {}),
      ...(q.format ? { format: q.format } : {}),
      ...(q.q ? { file_name: { contains: q.q, mode: 'insensitive' } } : {}),
    };
    const [items, total] = await Promise.all([
      this.db.reportExport.findMany({ where, omit: { content: true }, orderBy: { created_at: 'desc' }, take: q.limit, skip: q.offset }),
      this.db.reportExport.count({ where }),
    ]);
    return { items, total };
  }
}

export type ProjectRow = Awaited<ReturnType<ReportRepository['projects']>>[number];
export type ExportRow = Awaited<ReturnType<ReportRepository['createExport']>>;

export const reportRepository = new ReportRepository();
