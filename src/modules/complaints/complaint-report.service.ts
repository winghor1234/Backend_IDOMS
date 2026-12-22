import { actorNames } from '@/common/people/actor-name.repository';
import type { DataScope } from '@/common/access/data-scope';
import { peopleSeeing } from '@/common/access/scope-where';
import { type StaffRepository, staffRepository } from '@/common/people/staff.repository';
import { isoDate, todayUtc } from '@/common/utils/date-only';
import type { XlsxExport } from '@/common/utils/xlsx';
import type { ComplaintCategory } from '@/generated/prisma/client';
import { type ComplaintRepository, complaintRepository } from '@/modules/complaints/complaint.repository';
import {
  CATEGORY_LO,
  COMPLAINT_CATEGORIES,
  COMPLAINT_STATUSES,
  OUTCOMES,
  OUTCOME_LO,
  WORK,
  addDays,
  byUrgency,
  figuresOf,
  lastMonths,
  periodRange,
} from '@/modules/complaints/complaint.rules';
import type { ReportQuery } from '@/modules/complaints/complaint.schema';
import type { ComplaintOptions, ComplaintReport, ComplaintSummary, OfficerLoad } from '@/modules/complaints/complaint.types';
import { toBusiness, toListItem } from '@/modules/complaints/complaint.view';

const URGENT_TOP = 5;
const BUSINESS_TOP = 5;
const MONTHS = 6;
const YEAR_DAYS = 365;

/** The overview, the resolution report and the pickers (officers, businesses). */
export class ComplaintReportService {
  constructor(
    private readonly repo: ComplaintRepository = complaintRepository,
    private readonly staff: Pick<StaffRepository, 'withPermission'> = staffRepository,
  ) {}

  async summary(organizationId: bigint, scope: DataScope): Promise<ComplaintSummary> {
    const today = todayUtc();
    const [rows, officers] = await Promise.all([this.repo.all(organizationId, scope), this.officers(organizationId, scope)]);
    const who = await actorNames.lookup(rows.map((r) => r.officer_id));
    const items = rows.map((r) => toListItem(r, who, today));
    const open = items.filter((i) => i.open);
    const counts = Object.fromEntries(COMPLAINT_STATUSES.map((s) => [s, items.filter((i) => i.status === s).length])) as ComplaintSummary['counts'];
    return {
      counts,
      open: open.length,
      unassigned: open.filter((i) => !i.officer).length,
      late: open.filter((i) => i.late).length,
      done: items.length - open.length,
      avg_days: figuresOf(rows).avg_days,
      urgent: [...open].sort(byUrgency).slice(0, URGENT_TOP),
      categories: COMPLAINT_CATEGORIES.map((category) => ({ category, count: items.filter((i) => i.category === category).length })),
      officers,
      businesses: this.topBusinesses(rows, addDays(today, -YEAR_DAYS)),
    };
  }

  /** "ລາຍງານການແກ້ໄຂ": complaints received in the period, plus the last 6 months' flow. */
  async report(organizationId: bigint, scope: DataScope, q: ReportQuery): Promise<ComplaintReport> {
    const today = todayUtc();
    const { from, to } = periodRange(q.period, today);
    const months = lastMonths(to, MONTHS);
    const monthStart = new Date(`${months[0]}-01T00:00:00.000Z`);
    const rows = await this.repo.forReport(organizationId, scope, monthStart < from ? monthStart : from, to, q.category);
    const inPeriod = rows.filter((r) => r.received_date >= from && r.received_date <= to);
    const done = inPeriod.filter((r) => r.decided_at);
    const categories = q.category ? [q.category] : COMPLAINT_CATEGORIES;
    const month = (d: Date | null) => (d ? isoDate(d).slice(0, 7) : null);
    return {
      period: q.period,
      from: isoDate(from),
      to: isoDate(to),
      category: q.category ?? null,
      totals: figuresOf(inPeriod),
      months: months.map((m) => ({
        month: m,
        received: rows.filter((r) => month(r.received_date) === m).length,
        done: rows.filter((r) => month(r.decided_at) === m).length,
      })),
      outcomes: OUTCOMES.map((outcome) => ({ outcome, count: done.filter((r) => r.outcome === outcome).length })),
      rows: categories.map((category: ComplaintCategory) => ({ category, ...figuresOf(inPeriod.filter((r) => r.category === category)) })),
    };
  }

  async reportXlsx(organizationId: bigint, scope: DataScope, q: ReportQuery): Promise<XlsxExport> {
    const r = await this.report(organizationId, scope, q);
    const pct = (v: number | null) => (v === null ? '' : `${v}%`);
    return {
      filename: `complaint-report-${r.from}-${r.to}.xlsx`,
      sheets: [
        {
          name: 'ຕາມປະເພດ',
          headers: ['ປະເພດ', 'ຮັບເຂົ້າ', 'ແກ້ໄຂແລ້ວ', 'ທັນກຳນົດ', 'ສະເລ່ຍ (ມື້)'],
          rows: [
            ...r.rows.map((x) => [CATEGORY_LO[x.category], x.received, x.done, pct(x.on_time_pct), x.avg_days ?? '']),
            ['ລວມ', r.totals.received, r.totals.done, pct(r.totals.on_time_pct), r.totals.avg_days ?? ''],
          ],
        },
        { name: 'ຜົນການແກ້ໄຂ', headers: ['ຜົນ', 'ຈຳນວນ'], rows: r.outcomes.map((o) => [OUTCOME_LO[o.outcome], o.count]) },
        { name: 'ລາຍເດືອນ', headers: ['ເດືອນ', 'ຮັບເຂົ້າ', 'ແກ້ໄຂແລ້ວ'], rows: r.months.map((m) => [m.month, m.received, m.done]) },
      ],
    };
  }

  async options(organizationId: bigint, scope: DataScope, q?: string): Promise<ComplaintOptions> {
    const [officers, projects] = await Promise.all([this.officers(organizationId, scope), this.repo.projectOptions(organizationId, scope, q)]);
    return { officers, businesses: projects.map(toBusiness) };
  }

  /** Everyone who may investigate, with their open complaints — busiest first. */
  private async officers(organizationId: bigint, scope: DataScope): Promise<OfficerLoad[]> {
    const [ids, groups] = await Promise.all([
      this.staff.withPermission(organizationId, WORK, peopleSeeing(scope)),
      this.repo.openPerOfficer(organizationId, scope),
    ]);
    const who = await actorNames.lookup(ids);
    const open = new Map(groups.map((g) => [String(g.officer_id), g._count._all]));
    return ids
      .map((id) => ({ officer: who(id) ?? { id, name: '—' }, open: open.get(String(id)) ?? 0 }))
      .sort((a, b) => b.open - a.open || a.officer.name.localeCompare(b.officer.name));
  }

  private topBusinesses(rows: Awaited<ReturnType<ComplaintRepository['all']>>, since: Date): ComplaintSummary['businesses'] {
    const by = new Map<string, ComplaintSummary['businesses'][number]>();
    for (const r of rows) {
      if (!r.project || r.received_date < since) continue;
      const b = by.get(String(r.project.id)) ?? { business: toBusiness(r.project), count: 0, categories: [] };
      b.count += 1;
      if (!b.categories.includes(r.category)) b.categories.push(r.category);
      by.set(String(r.project.id), b);
    }
    return [...by.values()].sort((a, b) => b.count - a.count).slice(0, BUSINESS_TOP);
  }
}

export const complaintReportService = new ComplaintReportService();
