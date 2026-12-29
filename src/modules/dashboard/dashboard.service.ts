import { isoDate, todayUtc } from '@/common/utils/date-only';
import type { DataScope } from '@/common/access/data-scope';
import { type ApprovalService, approvalService } from '@/modules/approvals/approval.service';
import type { ApprovalRequestView } from '@/modules/approvals/approval.types';
import { AUDIT_TABS, type AuditTab } from '@/modules/audits/audit.rules';
import { type BranchScopeService, branchScopeService } from '@/modules/branches/branch-scope.service';
import { auditReportService } from '@/modules/audits/audit-report.service';
import { certificateService } from '@/modules/certificates/certificate.service';
import { complaintReportService } from '@/modules/complaints/complaint-report.service';
import { type DashboardRepository, dashboardRepository } from '@/modules/dashboard/dashboard.repository';
import {
  addDays,
  bucketOf,
  byUrgency,
  CERT_DAYS,
  CHASE_DAYS,
  canDecide,
  complaintStep,
  DUE_SOON_DAYS,
  daysBetween,
  FIX_DAYS,
  progressOf,
  TASK_BUCKETS,
} from '@/modules/dashboard/dashboard.rules';
import type {
  ApprovalFigures,
  AuditFigures,
  ComplaintFigures,
  DashboardSummary,
  DashboardTask,
  DashboardTasks,
  Money,
  ObligationFigures,
  PaymentFigures,
} from '@/modules/dashboard/dashboard.types';
import { OPEN, STAGE_STATUSES, stageOf } from '@/modules/obligations/obligation.rules';
import { financeReportService } from '@/modules/payments/finance-report.service';
import type { ObligationStatus } from '@/generated/prisma/client';

export interface Viewer {
  userId: bigint;
  perms: readonly string[];
  /** The viewer's branch data scope — every figure and task stays inside it. */
  scope: DataScope;
}

const UNSENT: readonly ObligationStatus[] = ['DRAFT', 'REVIEW', 'RETURNED'];
const NAMES = 2;
const money = (count: number, amount: bigint | null): Money => ({ count, amount: (amount ?? 0n).toString() });
/** Runs a section only when the viewer may read it. */
const when = <T>(allowed: boolean, load: () => Promise<T>): Promise<T | null> => (allowed ? load() : Promise.resolve(null));

type TaskInput = Omit<DashboardTask, 'start' | 'due' | 'bucket' | 'used' | 'total' | 'late_days' | 'code' | 'label' | 'detail' | 'step' | 'amount' | 'count' | 'claimable'> &
  Partial<Pick<DashboardTask, 'code' | 'label' | 'detail' | 'step' | 'amount' | 'count' | 'claimable'>> & { start: Date; due: Date };

/** The open step's deadline and when it opened (built from its SLA days). */
function stepWindow(r: ApprovalRequestView): { start: Date; due: Date } {
  const step = r.steps.find((s) => s.step_no === r.current_step);
  const submitted = new Date(r.submitted_at);
  if (!step?.due_at) return { start: submitted, due: addDays(submitted, FIX_DAYS) };
  const due = new Date(step.due_at);
  return { start: step.sla_days ? addDays(due, -step.sla_days) : submitted, due };
}

/**
 * ໜ້າຫຼັກ (design `Dash`): the figures each role's KPIs and cards read, and "ວຽກຂອງຂ້ອຍ" — every
 * record waiting for this user, from every module, with its deadline.
 */
export class DashboardService {
  constructor(
    private readonly repo: DashboardRepository = dashboardRepository,
    private readonly approvals: Pick<ApprovalService, 'pending'> = approvalService,
    private readonly branches: Pick<BranchScopeService, 'approvalWhere'> = branchScopeService,
  ) {}

  /** Open approval requests of the viewer's branch (central approvers have the all-branch scope). */
  private async pendingFor(organizationId: bigint, v: Viewer): Promise<ApprovalRequestView[]> {
    return this.approvals.pending(organizationId, await this.branches.approvalWhere(organizationId, v.scope));
  }

  async summary(organizationId: bigint, v: Viewer): Promise<DashboardSummary> {
    const has = (code: string) => v.perms.includes(code);
    const today = todayUtc();
    const s = v.scope;
    const pending = has('approvals.read') ? this.pendingFor(organizationId, v) : null;
    const [branch, businesses, returned_projects, obligations, approvals, payments, audits, complaints, messages] = await Promise.all([
      this.repo.branchOf(organizationId, v.userId),
      when(has('projects.read'), () => this.repo.businesses(organizationId, s)),
      when(has('projects.read'), () => this.returnedProjectFigures(organizationId, s)),
      when(has('obligations.read'), () => this.obligationFigures(organizationId, s, today)),
      when(pending !== null, async () => this.approvalFigures((await pending) ?? [], v)),
      when(has('payments.read'), () => this.paymentFigures(organizationId, s)),
      when(has('audits.read'), () => this.auditFigures(organizationId, s, today)),
      when(has('complaints.read'), () => this.complaintFigures(organizationId, s)),
      when(has('messaging.read'), async () => ({ failed: (await this.repo.failedMessages(organizationId, s))._count._all })),
    ]);
    return { branch, businesses, returned_projects, obligations, approvals, payments, audits, complaints, messages };
  }

  private async returnedProjectFigures(organizationId: bigint, s: DataScope) {
    const [count, first] = await this.repo.returnedProjectFigures(organizationId, s);
    return { count, first_code: first?.code ?? null };
  }

  private async obligationFigures(organizationId: bigint, s: DataScope, today: Date): Promise<ObligationFigures> {
    const [byStatus, overdue, soon, firstReturned, upcoming] = await this.repo.obligations(organizationId, s, today, DUE_SOON_DAYS);
    const stages = STAGE_STATUSES.map(() => ({ count: 0, amount: 0n }));
    let owedCount = 0;
    let owed = 0n;
    let unsent = 0n;
    let returned = 0;
    for (const r of byStatus) {
      const n = r._count._all;
      const stage = stageOf(r.status);
      if (stage !== null) {
        stages[stage]!.count += n;
        stages[stage]!.amount += r._sum.amount ?? 0n;
      }
      if (OPEN.includes(r.status)) {
        owedCount += n;
        owed += r._sum.balance ?? 0n;
      }
      if (UNSENT.includes(r.status)) unsent += r._sum.amount ?? 0n;
      if (r.status === 'RETURNED') returned = n;
    }
    return {
      owed: money(owedCount, owed),
      unsent: unsent.toString(),
      overdue: {
        ...money(overdue._count._all, overdue._sum.balance),
        max_days: overdue._min.due_date ? daysBetween(overdue._min.due_date, today) : 0,
      },
      due_soon: { ...money(soon._count._all, soon._sum.balance), first_due: soon._min.due_date ? isoDate(soon._min.due_date) : null },
      returned: { count: returned, first_code: firstReturned?.code ?? null },
      stages: stages.map((s) => money(s.count, s.amount)),
      upcoming: upcoming.map((o) => ({
        id: o.id,
        code: o.code,
        business: o.project.company.name,
        due_date: isoDate(o.due_date),
        balance: o.balance.toString(),
        days: daysBetween(today, o.due_date),
      })),
    };
  }

  private approvalFigures(views: ApprovalRequestView[], v: Viewer): ApprovalFigures {
    const now = new Date();
    const late = (r: ApprovalRequestView) => stepWindow(r).due < now;
    const mine = views.filter((r) => canDecide(r, v.userId, v.perms));
    const extensions = views.filter((r) => r.type === 'OBJECTION');
    return {
      pending: views.length,
      late: views.filter(late).length,
      mine: mine.length,
      mine_late: mine.filter(late).length,
      mine_types: new Set(mine.map((r) => r.type)).size,
      extensions: { count: extensions.length, first_code: extensions[0]?.code ?? null },
    };
  }

  private async paymentFigures(organizationId: bigint, scope: DataScope): Promise<PaymentFigures> {
    const s = await financeReportService.summary(organizationId, scope);
    return { waiting: s.waiting, received_month: s.received_month, months: s.months };
  }

  private async auditFigures(organizationId: bigint, s: DataScope, today: Date): Promise<AuditFigures> {
    const [open, late, waiting, waitingNames, projects] = await this.repo.audits(organizationId, s, today);
    const verdicts = await auditReportService.verdicts(
      organizationId,
      today.getUTCFullYear(),
      projects.map((p) => p.id),
    );
    const compliance = Object.fromEntries(AUDIT_TABS.map((t) => [t, 0])) as Record<AuditTab, number>;
    const non: string[] = [];
    for (const p of projects) {
      const tab: AuditTab = verdicts.get(p.id.toString())?.verdict ?? 'WAIT';
      compliance[tab] += 1;
      if (tab === 'NON') non.push(p.name);
    }
    return {
      open_findings: open,
      late_findings: late,
      waiting: { count: waiting, names: waitingNames.map((a) => a.project.name) },
      compliance,
      non_names: non.slice(0, NAMES),
      businesses: projects.length,
    };
  }

  private async complaintFigures(organizationId: bigint, scope: DataScope): Promise<ComplaintFigures> {
    const [s, [linked, first]] = await Promise.all([
      complaintReportService.summary(organizationId, scope),
      this.repo.linkedComplaints(organizationId, scope),
    ]);
    return {
      new: s.counts.NEW,
      investigating: s.counts.INVESTIGATING,
      late: s.late,
      open: s.open,
      done: s.done,
      avg_days: s.avg_days,
      linked: { count: linked, first },
    };
  }

  async tasks(organizationId: bigint, v: Viewer): Promise<DashboardTasks> {
    const has = (code: string) => v.perms.includes(code);
    const today = todayUtc();
    const lists = await Promise.all([
      when(has('approvals.read'), () => this.approvalTasks(organizationId, v)),
      when(has('obligations.manage'), () => this.obligationTasks(organizationId, v.scope, today)),
      when(has('projects.manage'), () => this.projectTasks(organizationId, v.scope)),
      when(has('payments.verify'), () => this.verifyTasks(organizationId, v)),
      when(has('payments.record'), () => this.evidenceTasks(organizationId, v.scope)),
      when(has('certificates.issue'), () => this.certificateTasks(organizationId, v.scope)),
      when(has('audits.manage'), () => this.auditTasks(organizationId, v.userId)),
      when(has('complaints.read'), () => this.complaintTasks(organizationId, v)),
      when(has('messaging.send'), () => this.messageTasks(organizationId, v.scope)),
    ]);
    const items = lists
      .flatMap((l) => l ?? [])
      .map((t) => this.task(t, today))
      .sort(byUrgency);
    const counts = Object.fromEntries(TASK_BUCKETS.map((b) => [b, items.filter((t) => t.bucket === b).length]));
    return { items, counts: { all: items.length, ...counts } as DashboardTasks['counts'] };
  }

  private task(t: TaskInput, today: Date): DashboardTask {
    const { start, due, ...rest } = t;
    return {
      code: null,
      label: null,
      detail: null,
      step: null,
      amount: null,
      count: null,
      claimable: false,
      ...rest,
      start: isoDate(start),
      due: isoDate(due),
      bucket: bucketOf(due, today),
      ...progressOf(start, due, today),
    };
  }

  private async approvalTasks(organizationId: bigint, v: Viewer): Promise<TaskInput[]> {
    const views = await this.pendingFor(organizationId, v);
    return views
      .filter((r) => canDecide(r, v.userId, v.perms))
      .map((r) => ({
        key: `a${r.id}`,
        kind: 'APPROVAL',
        ref_id: r.id,
        code: r.code,
        label: r.company ?? r.title,
        detail: r.type,
        amount: r.amount?.toString() ?? null,
        ...stepWindow(r),
      }));
  }

  private async obligationTasks(organizationId: bigint, s: DataScope, today: Date): Promise<TaskInput[]> {
    const [overdue, returned] = await Promise.all([
      this.repo.overdueObligations(organizationId, s, today),
      this.repo.returnedObligations(organizationId, s),
    ]);
    return [
      ...overdue.map((o): TaskInput => ({
        key: `c${o.id}`,
        kind: 'COLLECT',
        ref_id: o.id,
        code: o.code,
        label: o.project.company.name,
        detail: o.status,
        amount: o.balance.toString(),
        start: o.due_date,
        due: addDays(o.due_date, CHASE_DAYS),
      })),
      ...returned.map((o): TaskInput => ({
        key: `r${o.id}`,
        kind: 'FIX_OBLIGATION',
        ref_id: o.id,
        code: o.code,
        label: o.project.company.name,
        amount: o.amount.toString(),
        start: o.updated_at,
        due: addDays(o.updated_at, FIX_DAYS),
      })),
    ];
  }

  private async projectTasks(organizationId: bigint, s: DataScope): Promise<TaskInput[]> {
    return (await this.repo.returnedProjects(organizationId, s)).map((p) => ({
      key: `p${p.id}`,
      kind: 'FIX_PROJECT',
      ref_id: p.id,
      code: p.code,
      label: p.name,
      start: p.updated_at,
      due: addDays(p.updated_at, FIX_DAYS),
    }));
  }

  private async verifyTasks(organizationId: bigint, v: Viewer): Promise<TaskInput[]> {
    return (await this.repo.paymentsToVerify(organizationId, v.scope, v.userId)).map((p) => ({
      key: `v${p.id}`,
      kind: 'VERIFY_PAYMENT',
      ref_id: p.id,
      code: p.code,
      label: p.company.name,
      amount: p.amount.toString(),
      start: p.created_at,
      due: addDays(p.created_at, FIX_DAYS),
    }));
  }

  private async evidenceTasks(organizationId: bigint, s: DataScope): Promise<TaskInput[]> {
    return (await this.repo.paymentsNeedingEvidence(organizationId, s)).map((p) => ({
      key: `e${p.id}`,
      kind: 'RESUBMIT_PAYMENT',
      ref_id: p.id,
      code: p.code,
      label: p.company.name,
      amount: p.amount.toString(),
      start: p.updated_at,
      due: addDays(p.updated_at, FIX_DAYS),
    }));
  }

  private async certificateTasks(organizationId: bigint, s: DataScope): Promise<TaskInput[]> {
    const ready = await certificateService.ready(organizationId, s, { limit: 50, offset: 0 });
    return ready.items.map((o) => {
      const closed = o.closed_at ? new Date(o.closed_at) : new Date();
      return {
        key: `t${o.id}`,
        kind: 'CERTIFICATE',
        ref_id: o.id,
        code: o.code,
        label: o.company.name,
        amount: o.amount,
        start: closed,
        due: addDays(closed, CERT_DAYS),
      };
    });
  }

  private async auditTasks(organizationId: bigint, userId: bigint): Promise<TaskInput[]> {
    return (await this.repo.myOpenAudits(organizationId, userId)).map((a) => ({
      key: `u${a.id}`,
      kind: 'AUDIT',
      ref_id: a.id,
      code: a.code,
      label: a.project.name,
      detail: a.type,
      start: a.created_at,
      due: a.due_date ?? a.visit_date,
    }));
  }

  private async complaintTasks(organizationId: bigint, v: Viewer): Promise<TaskInput[]> {
    const rows = await this.repo.actionableComplaints(organizationId, v.scope);
    return rows.flatMap((c): TaskInput[] => {
      const step = complaintStep(c, v.userId, v.perms);
      if (!step) return [];
      const decided = step === 'close' ? c.decided_at : null;
      return [
        {
          key: `m${c.id}`,
          kind: 'COMPLAINT',
          ref_id: c.id,
          code: c.code,
          label: c.title,
          step,
          claimable: step === 'assign' && v.perms.includes('complaints.work'),
          start: decided ?? c.received_date,
          due: decided ? addDays(decided, FIX_DAYS) : c.due_date,
        },
      ];
    });
  }

  private async messageTasks(organizationId: bigint, s: DataScope): Promise<TaskInput[]> {
    const failed = await this.repo.failedMessages(organizationId, s);
    const since = failed._min.updated_at;
    if (!failed._count._all || !since) return [];
    return [{ key: 'failed', kind: 'FAILED_MESSAGES', ref_id: 0n, count: failed._count._all, start: since, due: addDays(since, 1) }];
  }
}

export const dashboardService = new DashboardService();
