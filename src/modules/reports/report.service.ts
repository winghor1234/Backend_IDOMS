import type { ReportExport } from '@/generated/prisma/client';
import type { DataScope } from '@/common/access/data-scope';
import { type BranchScopeService, branchScopeService } from '@/modules/branches/branch-scope.service';
import { ConflictError, NotFoundError } from '@/common/errors';
import { actorNames } from '@/common/people/actor-name.repository';
import { isoDate, todayUtc } from '@/common/utils/date-only';
import { paginate, type Paginated } from '@/common/utils/pagination';
import { buildWorkbook } from '@/common/utils/xlsx';
import { type AuditReportService, auditReportService } from '@/modules/audits/audit-report.service';
import { type ExportRow, type ProjectRow, type ReportRepository, reportRepository } from '@/modules/reports/report.repository';
import {
  addMessage,
  addObligation,
  addPayment,
  complianceOf,
  emptyMetrics,
  isExpired,
  type Metrics,
  mainBank,
  rangeOf,
} from '@/modules/reports/report.rules';
import type { CreateExportInput, ListExportsQuery, ReportFilters } from '@/modules/reports/report.schema';
import { reportRowCount, reportSheet } from '@/modules/reports/report.sheet';
import type { ExportItem, ReportData, ReportRow } from '@/modules/reports/report.types';

const rowOf = (p: ProjectRow, m: Metrics, audit: Parameters<typeof complianceOf>[0]): ReportRow => ({
  project_id: p.id,
  code: p.code,
  name: p.name,
  company: p.company.name,
  tin: p.company.tin,
  sector: p.sector,
  province: p.province,
  district: p.district,
  ...complianceOf(audit),
  billed: m.billed.toString(),
  paid: m.paid.toString(),
  pending: m.pending.toString(),
  owed: m.owed.toString(),
  chased: m.chased,
  overdue: m.overdue.toString(),
  overdue_days: m.overdue_days,
  verified: m.verified.toString(),
  verifying: m.verifying.toString(),
  main_bank: mainBank(m.banks),
  sent: m.sent,
  failed: m.failed,
  channels: [...m.channels].sort(),
});

const fileNameOf = (i: CreateExportInput): string =>
  `report-${i.kind.toLowerCase()}-${i.filters.year}${i.filters.quarter ? `-q${i.filters.quarter}` : ''}.${i.format === 'XLSX' ? 'xlsx' : 'pdf'}`;

/**
 * ລາຍງານ (design `Rpt`): every registered business with what it owes, paid, was chased for and
 * was told in the chosen year / quarter. The seven reports are views of the same rows, so the
 * screen switches between them without asking again; exports keep their own copy.
 */
export class ReportService {
  constructor(
    private readonly repo: ReportRepository = reportRepository,
    private readonly audits: Pick<AuditReportService, 'verdicts'> = auditReportService,
    private readonly branches: Pick<BranchScopeService, 'colleagueIds'> = branchScopeService,
  ) {}

  /** `scope` = the reader's branch data scope: only that branch's businesses are reported. */
  async data(organizationId: bigint, scope: DataScope, f: ReportFilters): Promise<ReportData> {
    const range = rangeOf(f.year, f.quarter);
    const registered = await this.repo.projects(organizationId, scope, f);
    const verdicts = await this.audits.verdicts(organizationId, f.year, registered.map((p) => p.id));
    const auditOf = (p: ProjectRow) => verdicts.get(p.id.toString());
    const projects = f.compliance ? registered.filter((p) => complianceOf(auditOf(p)).compliance === f.compliance) : registered;
    const ids = projects.map((p) => p.id);
    const [obligations, allocations, messages] = await Promise.all([
      this.repo.obligations(ids, range),
      this.repo.allocations(ids, range),
      this.repo.messages([...new Set(projects.map((p) => p.company.id))], range),
    ]);
    const chases = await this.repo.chaseCounts(obligations.map((o) => o.id));

    const metrics = new Map(ids.map((id) => [id.toString(), emptyMetrics()]));
    const of = (projectId: bigint) => metrics.get(projectId.toString());
    const today = todayUtc();
    for (const o of obligations) {
      const m = of(o.project_id);
      if (m) addObligation(m, { ...o, chased: o._count.collection + (chases.get(o.id.toString()) ?? 0) }, today);
    }
    const months = new Map<number, bigint>();
    for (const a of allocations) {
      const m = of(a.obligation.project_id);
      if (!m) continue;
      addPayment(m, { status: a.payment.status, amount: a.amount, bank: a.payment.bank?.code ?? null });
      if (a.payment.status === 'VERIFIED') {
        const month = a.payment.paid_date.getUTCMonth() + 1;
        months.set(month, (months.get(month) ?? 0n) + a.amount);
      }
    }
    // a message about no obligation (e.g. a licence reminder) goes to the company's first business
    const firstOfCompany = new Map<string, bigint>();
    for (const p of [...projects].sort((a, b) => (a.id < b.id ? -1 : 1))) {
      if (!firstOfCompany.has(p.company.id.toString())) firstOfCompany.set(p.company.id.toString(), p.id);
    }
    for (const msg of messages) {
      const projectId = msg.obligation?.project_id ?? (msg.company_id ? firstOfCompany.get(msg.company_id.toString()) : undefined);
      const m = projectId === undefined ? undefined : of(projectId);
      if (m) addMessage(m, msg);
    }

    const first = range.from.getUTCMonth() + 1;
    const last = range.to.getUTCMonth() + 1;
    return {
      as_of: new Date().toISOString(),
      from: isoDate(range.from),
      to: isoDate(range.to),
      rows: projects.map((p) => rowOf(p, metrics.get(p.id.toString()) ?? emptyMetrics(), auditOf(p))),
      months: Array.from({ length: last - first + 1 }, (_, i) => ({
        month: first + i,
        received: (months.get(first + i) ?? 0n).toString(),
      })),
    };
  }

  /** "ສ້າງໄຟລ໌": an Excel file is built and kept; a PDF is printed by the browser, only noted here. */
  async createExport(organizationId: bigint, userId: bigint, scope: DataScope, input: CreateExportInput): Promise<ExportItem> {
    const fileName = fileNameOf(input);
    const base = {
      organization_id: organizationId,
      kind: input.kind,
      format: input.format,
      file_name: fileName,
      filters: { ...input.filters, province_id: input.filters.province_id?.toString(), district_id: input.filters.district_id?.toString(), summary: input.summary, chart: input.chart },
      filter_label: input.filter_label,
      created_by: userId,
    };
    let saved: ExportRow;
    try {
      const { rows } = await this.data(organizationId, scope, input.filters);
      const content =
        input.format === 'XLSX'
          ? new Uint8Array(await buildWorkbook(reportSheet(input.kind, rows, { fileName, filterLabel: input.filter_label, summary: input.summary })))
          : null;
      saved = await this.repo.createExport({ ...base, rows: reportRowCount(input.kind, rows), content });
    } catch (e) {
      saved = await this.repo.createExport({ ...base, status: 'FAILED', error: (e instanceof Error ? e.message : String(e)).slice(0, 500) });
    }
    return (await this.items([saved]))[0] as ExportItem;
  }

  async listExports(organizationId: bigint, scope: DataScope, q: ListExportsQuery): Promise<Paginated<ExportItem>> {
    const by = await this.branches.colleagueIds(organizationId, scope);
    const { items, total } = await this.repo.listExports(organizationId, by, q);
    return paginate(await this.items(items), total, q);
  }

  /** A kept Excel file, while it is still within its 30 days. */
  async exportFile(organizationId: bigint, id: bigint): Promise<{ name: string; content: Buffer }> {
    const x = await this.repo.findExport(organizationId, id);
    if (!x || x.format !== 'XLSX' || x.status !== 'READY' || !x.content) throw new NotFoundError('Export file not found');
    if (isExpired(x.created_at, new Date())) throw new ConflictError('The file has expired — make it again');
    return { name: x.file_name, content: Buffer.from(x.content) };
  }

  private async items(rows: Omit<ReportExport, 'content'>[]): Promise<ExportItem[]> {
    const who = await actorNames.lookup(rows.map((r) => r.created_by));
    const now = new Date();
    return rows.map((r) => ({
      id: r.id,
      kind: r.kind,
      format: r.format,
      file_name: r.file_name,
      filters: r.filters,
      filter_label: r.filter_label,
      rows: r.rows,
      status: r.status === 'READY' && isExpired(r.created_at, now) ? 'EXPIRED' : r.status,
      error: r.error,
      created_by: who(r.created_by)?.name ?? null,
      created_at: r.created_at.toISOString(),
    }));
  }
}

export const reportService = new ReportService();
