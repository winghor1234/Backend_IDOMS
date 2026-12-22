import { actorNames } from '@/common/people/actor-name.repository';
import type { DataScope } from '@/common/access/data-scope';
import { peopleSeeing } from '@/common/access/scope-where';
import { type StaffRepository, staffRepository } from '@/common/people/staff.repository';
import { isoDate } from '@/common/utils/date-only';
import type { XlsxExport } from '@/common/utils/xlsx';
import type { AuditVerdict } from '@/generated/prisma/client';
import { type AuditRepository, auditRepository } from '@/modules/audits/audit.repository';
import { AUDIT_TABS, HISTORY_YEARS, VERDICT_LO, average, categoryRates, tabOf } from '@/modules/audits/audit.rules';
import type { HistoryQuery } from '@/modules/audits/audit.schema';
import { AUDITOR_CODE } from '@/modules/audits/audit.service';
import type { AuditHistory, AuditOptions, AuditSummary, HistoryRow } from '@/modules/audits/audit.types';
import { toFinding, toListItem } from '@/modules/audits/audit.view';
import { type CriterionRepository, criterionRepository } from '@/modules/audits/criterion.repository';

const LIST_TOP = 6;

/** The overview, the 3-year history, the form's pickers and the reports' compliance figures. */
export class AuditReportService {
  constructor(
    private readonly repo: AuditRepository = auditRepository,
    private readonly criteria: Pick<CriterionRepository, 'thresholds'> = criterionRepository,
    private readonly staff: Pick<StaffRepository, 'withPermission'> = staffRepository,
  ) {}

  async summary(organizationId: bigint, scope: DataScope, year: number): Promise<AuditSummary> {
    const [audits, open, thresholds] = await Promise.all([
      this.repo.ofYear(organizationId, scope, year),
      this.repo.openFindings(organizationId, scope),
      this.criteria.thresholds(organizationId),
    ]);
    const who = await actorNames.lookup([...audits.map((a) => a.lead_id), ...open.map((f) => f.resolved_by)]);
    const items = audits.map((a) => toListItem(a, who));
    const sent = audits.filter((a) => a.status === 'SUBMITTED');
    const counts = Object.fromEntries(AUDIT_TABS.map((t) => [t, items.filter((i) => i.tab === t).length])) as AuditSummary['counts'];
    const leads = new Map<string, { open: number; total: number; id: bigint }>();
    for (const a of audits) {
      const l = leads.get(a.lead_id.toString()) ?? { open: 0, total: 0, id: a.lead_id };
      l.total += 1;
      if (a.status === 'OPEN') l.open += 1;
      leads.set(a.lead_id.toString(), l);
    }
    return {
      year,
      thresholds,
      total: audits.length,
      average: average(sent.map((a) => a.score ?? 0)),
      assessed: sent.length,
      counts,
      categories: categoryRates(sent.flatMap((a) => a.items)),
      non_compliant: items.filter((i) => i.tab === 'NON').slice(0, LIST_TOP),
      upcoming: items.filter((i) => i.tab === 'WAIT').slice(0, LIST_TOP),
      findings: open.slice(0, LIST_TOP).map((f) => ({ ...toFinding(f, who), audit_code: f.audit.code, company: f.audit.project.company.name })),
      load: [...leads.values()].map((l) => ({ lead: who(l.id) ?? { id: l.id, name: '—' }, open: l.open, total: l.total })),
    };
  }

  /** Scores of the last 3 years per business; the latest audit decides the result chip. */
  async history(organizationId: bigint, scope: DataScope, q: HistoryQuery): Promise<AuditHistory> {
    const years = Array.from({ length: HISTORY_YEARS }, (_, i) => q.year - HISTORY_YEARS + 1 + i);
    const audits = await this.repo.ofYears(organizationId, scope, years, q.q);
    const rows = new Map<string, HistoryRow>();
    for (const a of audits) {
      const key = a.project.id.toString();
      const row = rows.get(key) ?? {
        project_id: a.project.id,
        name: a.project.name,
        company: a.project.company.name,
        province: a.project.province,
        scores: years.map(() => null),
        trend: null,
        latest: { audit_id: a.id, tab: 'WAIT' as const },
      };
      // rows come oldest first, so the last one seen wins
      if (a.status === 'SUBMITTED') row.scores[years.indexOf(a.year)] = a.score;
      row.latest = { audit_id: a.id, tab: tabOf(a.status === 'SUBMITTED' ? a.verdict : null) };
      rows.set(key, row);
    }
    for (const r of rows.values()) {
      const [now, before] = [r.scores.at(-1), r.scores.at(-2)];
      r.trend = now != null && before != null ? now - before : null;
    }
    const list = [...rows.values()].sort((a, b) => a.name.localeCompare(b.name));
    return {
      years,
      averages: years.map((_, i) => average(list.map((r) => r.scores[i]).filter((s): s is number => s != null))),
      rows: list,
    };
  }

  async historyXlsx(organizationId: bigint, scope: DataScope, q: HistoryQuery): Promise<XlsxExport> {
    const h = await this.history(organizationId, scope, q);
    return {
      filename: `audit-history-${q.year}-${isoDate(new Date())}.xlsx`,
      sheets: [
        {
          name: 'ປະຫວັດຄະແນນ',
          headers: ['ໜ່ວຍທຸລະກິດ', 'ບໍລິສັດ', 'ແຂວງ', ...h.years.map(String), 'ທ່າອ່ຽງ', 'ຜົນຫຼ້າສຸດ'],
          rows: h.rows.map((r) => [r.name, r.company, r.province ?? '', ...r.scores.map((s) => s ?? ''), r.trend ?? '', VERDICT_LO[r.latest.tab]]),
        },
      ],
    };
  }

  async options(organizationId: bigint, scope: DataScope, q?: string): Promise<AuditOptions> {
    const [ids, projects] = await Promise.all([
      this.staff.withPermission(organizationId, AUDITOR_CODE, peopleSeeing(scope)),
      this.repo.projectOptions(organizationId, scope, q),
    ]);
    const who = await actorNames.lookup(ids);
    return {
      auditors: ids
        .map((id) => who(id))
        .filter((a) => a !== null)
        .sort((a, b) => a.name.localeCompare(b.name)),
      projects: projects.map((p) => ({
        id: p.id,
        code: p.code,
        name: p.name,
        company: p.company.name,
        province: p.province,
        last: p.audits[0] ?? null,
      })),
    };
  }

  /**
   * The newest sent verdict per project in the year (keyed by project id) — the compliance shown by
   * reports, the business list and the dashboard. Without `projectIds`: every assessed project.
   */
  async verdicts(organizationId: bigint, year: number, projectIds?: bigint[]): Promise<Map<string, { verdict: AuditVerdict | null; score: number | null }>> {
    if (projectIds && !projectIds.length) return new Map();
    const rows = await this.repo.verdictsOf(organizationId, year, projectIds);
    return new Map(rows.map((r) => [r.project_id.toString(), { verdict: r.verdict, score: r.score }]));
  }
}

export const auditReportService = new AuditReportService();
