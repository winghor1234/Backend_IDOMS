import { AuditAction, type Frequency, type Sector } from '@/generated/prisma/client';
import type { DataScope } from '@/common/access/data-scope';
import { AUDIT_ENTITY, recordAudit } from '@/common/audit';
import { ConflictError, NotFoundError } from '@/common/errors';
import { formatDocumentNo, nextDocumentNo } from '@/common/sequence/document-number';
import { isoDate, parseDate, todayUtc } from '@/common/utils/date-only';
import { withTransaction } from '@/infra/prisma';
import {
  type CoveredRow,
  type PeriodRepository,
  type PeriodRow,
  periodRepository,
} from '@/modules/periods/period.repository';
import {
  coverage,
  inCycle,
  lockedChange,
  PERIOD_STATUSES,
  periodStatus,
  planCycles,
  plansOverlap,
  type PlanTerms,
} from '@/modules/periods/period.rules';
import type { CalendarQuery, ListPeriodsQuery, PlanInput } from '@/modules/periods/period.schema';
import type {
  PeriodCalendar,
  PeriodDetail,
  PeriodDue,
  PeriodList,
  PeriodListItem,
  PeriodObligation,
  PeriodRequest,
  PlanView,
} from '@/modules/periods/period.types';

type PlanRow = PeriodRow['plan'];

/** The stored fields of a plan, from the form or from the row. */
interface PlanFields {
  name: string;
  fiscal_year: number;
  frequency: Frequency;
  due_day: number;
  grace_days: number;
  annual_deadline: string | Date;
  sectors: Sector[];
  advance_days: number[];
}

const periodKey = (d: Date) =>
  `${String(d.getUTCFullYear()).slice(2)}${String(d.getUTCMonth() + 1).padStart(2, '0')}`;

function toPlan(p: PlanRow): PlanView {
  return {
    id: p.id,
    name: p.name,
    fiscal_year: p.fiscal_year,
    frequency: p.frequency,
    due_day: p.due_day,
    grace_days: p.grace_days,
    annual_deadline: isoDate(p.annual_deadline),
    sectors: p.sectors,
    advance_days: p.advance_days,
    status: p.status,
    published_at: p.published_at,
  };
}

/** The obligation's new due date: an extension waiting or granted. */
function revisedDue(o: CoveredRow): string | null {
  const x = o.objections.find(
    (r) => r.new_due_date && (r.status === 'PENDING' || r.status === 'APPROVED'),
  );
  return x?.new_due_date ? isoDate(x.new_due_date) : null;
}

/**
 * ງວດ ແລະກຳນົດຊຳລະ (design `Per`): plans make cycles; an ACTIVE plan's cycle is the one place
 * that sets the due date of a matching obligation (`dueFor`). Figures come from the obligations.
 */
export class PeriodService {
  constructor(private readonly repo: PeriodRepository = periodRepository) {}

  /** Plans are org-wide; their figures count only the reader's branch (`scope`). */
  async list(organizationId: bigint, scope: DataScope, q: ListPeriodsQuery): Promise<PeriodList> {
    const rows = await this.summarize(
      organizationId,
      scope,
      await this.repo.listPeriods(organizationId, q),
    );
    const counts = Object.fromEntries([
      ['all', rows.length],
      ...PERIOD_STATUSES.map((s) => [s, rows.filter((r) => r.status === s).length]),
    ]);
    return {
      items: q.status ? rows.filter((r) => r.status === q.status) : rows,
      counts: counts as PeriodList['counts'],
    };
  }

  async get(organizationId: bigint, scope: DataScope, id: bigint): Promise<PeriodDetail> {
    const p = await this.repo.findPeriod(organizationId, id);
    if (!p) throw new NotFoundError('Period not found');
    const covered = await this.coveredOf(organizationId, scope, p);
    const item = this.figure(p, covered, todayUtc());
    const log = await this.repo.log(organizationId, p.id, p.plan_id);
    return {
      ...item,
      plan: toPlan(p.plan),
      obligations: covered.map((o): PeriodObligation => ({
        id: o.id,
        code: o.code,
        status: o.status,
        company: o.project.company.name,
        project: o.project.name,
        amount: o.amount,
        balance: o.balance,
        due_date: isoDate(o.due_date),
        revised_due: revisedDue(o),
      })),
      requests: covered.flatMap((o) =>
        o.objections.map((x): PeriodRequest => ({
          id: x.id,
          obligation_id: o.id,
          obligation_code: o.code,
          company: o.project.company.name,
          type: x.type,
          status: x.status,
          new_due_date: x.new_due_date ? isoDate(x.new_due_date) : null,
        })),
      ),
      log,
    };
  }

  async calendar(organizationId: bigint, scope: DataScope, q: CalendarQuery): Promise<PeriodCalendar> {
    const from = parseDate(q.from);
    const to = parseDate(q.to);
    const [periods, obligations] = await Promise.all([
      this.repo.periodsDueBetween(organizationId, from, to),
      this.repo.obligationsDueBetween(organizationId, scope, from, to),
    ]);
    return {
      periods: await this.summarize(organizationId, scope, periods),
      obligations: obligations.map((o) => ({
        id: o.id,
        code: o.code,
        company: o.project.company.name,
        due_date: isoDate(o.due_date),
        balance: o.balance,
        status: o.status,
      })),
    };
  }

  /** "ບັນທຶກຮ່າງ" / "ບັນທຶກ ແລະເປີດໃຊ້" — a new plan and its cycles. Returns the first cycle's id. */
  async createPlan(
    organizationId: bigint,
    userId: bigint,
    input: PlanInput,
  ): Promise<{ period_id: bigint }> {
    const terms = this.termsOf(input);
    if (input.publish) await this.assertNoOverlap(organizationId, input);
    const plan = await withTransaction(async (tx) => {
      const repo = this.repo.withDb(tx);
      const created = await repo.createPlan({
        organization_id: organizationId,
        ...this.fieldsOf(input),
        ...(input.publish
          ? { status: 'ACTIVE', published_at: new Date(), published_by: userId }
          : {}),
        created_by: userId,
        updated_by: userId,
      });
      await this.makeCycles(tx, organizationId, created.id, terms);
      return created;
    });
    this.audit(AuditAction.CREATE, plan, {
      after: { ...this.fieldsOf(input), status: plan.status },
    });
    return this.firstPeriod(plan.id);
  }

  /**
   * Edit a plan. A draft is rebuilt; a published plan keeps its year and cycle — only its rules
   * change, and the due dates of its open cycles follow (issued obligations keep theirs).
   */
  async updatePlan(
    organizationId: bigint,
    userId: bigint,
    id: bigint,
    input: PlanInput,
  ): Promise<{ period_id: bigint }> {
    const before = await this.repo.findPlan(organizationId, id);
    if (!before) throw new NotFoundError('Plan not found');
    if (lockedChange(before.status, before, input)) {
      throw new ConflictError('A published plan cannot change its year or cycle');
    }
    const publishing = input.publish && before.status === 'DRAFT';
    if (before.status === 'ACTIVE' || publishing)
      await this.assertNoOverlap(organizationId, input, id);
    const terms = this.termsOf(input);
    const after = await withTransaction(async (tx) => {
      const repo = this.repo.withDb(tx);
      const plan = await repo.updatePlan(id, {
        ...this.fieldsOf(input),
        ...(publishing ? { status: 'ACTIVE', published_at: new Date(), published_by: userId } : {}),
        updated_by: userId,
      });
      if (before.status === 'DRAFT') {
        await repo.deletePeriodsOf(id);
        await this.makeCycles(tx, organizationId, id, terms);
      } else {
        await this.moveOpenDues(repo, id, terms);
      }
      return plan;
    });
    this.audit(AuditAction.UPDATE, after, {
      before: { ...this.fieldsOf(before), status: before.status },
      after: { ...this.fieldsOf(input), status: after.status },
    });
    return this.firstPeriod(id);
  }

  /** "ປິດງວດ" — unpaid obligations stay in collection. */
  async close(organizationId: bigint, userId: bigint, scope: DataScope, id: bigint): Promise<PeriodDetail> {
    const p = await this.repo.findPeriod(organizationId, id);
    if (!p) throw new NotFoundError('Period not found');
    if (p.plan.status !== 'ACTIVE')
      throw new ConflictError('Only a period of a published plan can be closed');
    if (!(await this.repo.closePeriod(id, userId)).count)
      throw new ConflictError('This period is already closed');
    recordAudit({
      action: AuditAction.UPDATE,
      entityType: AUDIT_ENTITY.PAYMENT_PERIOD,
      entityId: id,
      entityLabel: `${p.code} ${p.name}`,
      changes: [{ field: 'status', from: 'open', to: 'closed' }],
    });
    return this.get(organizationId, scope, id);
  }

  /** The due date an active period sets for an obligation of this sector, cycle and start — or null. */
  async dueFor(
    organizationId: bigint,
    sector: Sector,
    frequency: Frequency,
    start: Date,
  ): Promise<PeriodDue | null> {
    const c = await this.repo.activeCycleFor(organizationId, sector, frequency, start);
    return c ? { due: c.due_date, period: { id: c.id, code: c.code, name: c.name } } : null;
  }

  // ── helpers ──

  private async firstPeriod(planId: bigint): Promise<{ period_id: bigint }> {
    const [first] = await this.repo.periodsOf(planId);
    if (!first) throw new NotFoundError('The plan has no period');
    return { period_id: first.id };
  }

  private termsOf(input: PlanInput): PlanTerms {
    return { ...input, annual_deadline: parseDate(input.annual_deadline) };
  }

  private fieldsOf(p: PlanFields) {
    return {
      name: p.name,
      fiscal_year: p.fiscal_year,
      frequency: p.frequency,
      due_day: p.due_day,
      grace_days: p.grace_days,
      annual_deadline:
        typeof p.annual_deadline === 'string' ? parseDate(p.annual_deadline) : p.annual_deadline,
      sectors: p.sectors,
      advance_days: [...p.advance_days].sort((a, b) => b - a),
    };
  }

  private async assertNoOverlap(organizationId: bigint, input: PlanInput, exceptId?: bigint) {
    const clash = (await this.repo.activePlansOf(organizationId, input.fiscal_year, exceptId)).find(
      (p) => plansOverlap(p, input),
    );
    if (clash)
      throw new ConflictError(
        `"${clash.name}" already sets the due dates of these sectors for this year and cycle`,
      );
  }

  private async makeCycles(
    tx: Parameters<Parameters<typeof withTransaction>[0]>[0],
    organizationId: bigint,
    planId: bigint,
    terms: PlanTerms,
  ) {
    const rows = [];
    for (const c of planCycles(terms)) {
      const key = periodKey(c.start);
      rows.push({
        organization_id: organizationId,
        plan_id: planId,
        code: formatDocumentNo('PRD', await nextDocumentNo(tx, organizationId, 'PRD', key), key),
        name: c.name,
        period_start: c.start,
        period_end: c.end,
        due_date: c.due,
      });
    }
    await this.repo.withDb(tx).createPeriods(rows);
  }

  private async moveOpenDues(repo: PeriodRepository, planId: bigint, terms: PlanTerms) {
    const dues = new Map(planCycles(terms).map((c) => [c.start.getTime(), c.due]));
    for (const p of await repo.periodsOf(planId)) {
      const due = dues.get(p.period_start.getTime());
      if (!p.closed_at && due && due.getTime() !== p.due_date.getTime())
        await repo.setPeriodDue(p.id, due);
    }
  }

  private coveredOf(organizationId: bigint, scope: DataScope, p: PeriodRow) {
    return this.repo.covered(organizationId, scope, {
      frequency: p.plan.frequency,
      sectors: p.plan.sectors,
      from: p.period_start,
      to: p.period_end,
    });
  }

  /** List rows with their figures: one obligation query per plan, matched to its cycles. */
  private async summarize(organizationId: bigint, scope: DataScope, periods: PeriodRow[]): Promise<PeriodListItem[]> {
    const plans = new Map<bigint, { plan: PlanRow; from: Date; to: Date }>();
    for (const p of periods) {
      const g = plans.get(p.plan_id);
      plans.set(p.plan_id, {
        plan: p.plan,
        from: g && g.from < p.period_start ? g.from : p.period_start,
        to: g && g.to > p.period_end ? g.to : p.period_end,
      });
    }
    const pool = new Map<bigint, CoveredRow[]>();
    for (const [planId, g] of plans) {
      pool.set(
        planId,
        await this.repo.covered(organizationId, scope, {
          frequency: g.plan.frequency,
          sectors: g.plan.sectors,
          from: g.from,
          to: g.to,
        }),
      );
    }
    return this.figures(periods, pool);
  }

  private figures(periods: PeriodRow[], pool: Map<bigint, CoveredRow[]>): PeriodListItem[] {
    const today = todayUtc();
    return periods.map((p) => this.figure(p, pool.get(p.plan_id) ?? [], today));
  }

  /** One period with its figures, from the obligations of its plan. */
  private figure(p: PeriodRow, pool: CoveredRow[], today: Date): PeriodListItem {
    const cycle = {
      frequency: p.plan.frequency,
      sectors: p.plan.sectors,
      start: p.period_start,
      end: p.period_end,
    };
    const rows = pool.filter((o) =>
      inCycle(
        {
          frequency: o.obligation_type.frequency,
          sector: o.project.sector,
          period_start: o.period_start,
        },
        cycle,
      ),
    );
    const c = coverage(rows);
    return {
      id: p.id,
      code: p.code,
      name: p.name,
      frequency: p.plan.frequency,
      fiscal_year: p.plan.fiscal_year,
      period_start: isoDate(p.period_start),
      period_end: isoDate(p.period_end),
      due_date: isoDate(p.due_date),
      closed_at: p.closed_at,
      status: periodStatus(
        {
          planStatus: p.plan.status,
          closedAt: p.closed_at,
          due: p.due_date,
          graceDays: p.plan.grace_days,
          left: c.left,
        },
        today,
      ),
      ...c,
    };
  }

  private audit(
    action: AuditAction,
    plan: { id: bigint; name: string },
    diff: { before?: object; after?: object },
  ) {
    recordAudit({
      action,
      entityType: AUDIT_ENTITY.PERIOD_PLAN,
      entityId: plan.id,
      entityLabel: plan.name,
      before: diff.before as Record<string, unknown> | undefined,
      after: diff.after as Record<string, unknown> | undefined,
    });
  }
}

export const periodService = new PeriodService();
