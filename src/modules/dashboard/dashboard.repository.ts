import type { ComplaintStatus, ObligationStatus, ProjectStatus } from '@/generated/prisma/client';
import type { DataScope } from '@/common/access/data-scope';
import {
  auditScope,
  complaintScope,
  messageScope,
  obligationScope,
  paymentScope,
  projectScope,
} from '@/common/access/scope-where';
import { BaseRepository } from '@/infra/prisma';
import { addDays } from '@/modules/dashboard/dashboard.rules';
import { OPEN } from '@/modules/obligations/obligation.rules';

/** Registered businesses (the reports' rule): drafts and requests under review are left out. */
const REGISTERED: ProjectStatus[] = ['ACTIVE', 'SUSPENDED', 'CLOSED'];
const CHASED: ObligationStatus[] = ['NOTIFIED', 'COLLECTING', 'ESCALATED'];
/** Complaint statuses that can wait for someone (CLOSED never does). */
const ACTIONABLE: ComplaintStatus[] = ['NEW', 'RECEIVED', 'REVIEWING', 'ASSIGNED', 'INVESTIGATING', 'RESOLVED', 'REJECTED'];
const OPEN_COMPLAINTS: ComplaintStatus[] = ['NEW', 'RECEIVED', 'REVIEWING', 'ASSIGNED', 'INVESTIGATING'];
const TASK_LIMIT = 50;
const NAMES = 2;

const live = (organizationId: bigint) => ({ organization_id: organizationId, deleted_at: null });
// Every figure and task follows the viewer's branch data scope (`common/access/data-scope.ts`).
const liveObligations = (organizationId: bigint, s: DataScope) => ({ ...live(organizationId), AND: [obligationScope(s)] });
const liveProjects = (organizationId: bigint, s: DataScope) => ({ ...live(organizationId), ...projectScope(s) });
const livePayments = (organizationId: bigint, s: DataScope) => ({ ...live(organizationId), ...paymentScope(s) });
const liveComplaints = (organizationId: bigint, s: DataScope) => ({ ...live(organizationId), AND: [complaintScope(s)] });
const audits = (organizationId: bigint, s: DataScope) => ({ organization_id: organizationId, AND: [auditScope(s)] });
const company = { select: { company: { select: { name: true } } } } as const;

/**
 * Read-only figures and "my tasks" for the dashboard, across the modules' tables (like the
 * reports repository) — one place, so the home page needs a single round trip.
 */
export class DashboardRepository extends BaseRepository {
  async branchOf(organizationId: bigint, userId: bigint): Promise<string | null> {
    const m = await this.db.organizationMember.findFirst({
      where: { organization_id: organizationId, user_id: userId, deleted_at: null },
      select: { branch: { select: { name: true } } },
    });
    return m?.branch?.name ?? null;
  }

  businesses(organizationId: bigint, s: DataScope) {
    return this.db.project.count({ where: liveProjects(organizationId, s) });
  }

  obligations(organizationId: bigint, s: DataScope, today: Date, soonDays: number) {
    const open = { ...liveObligations(organizationId, s), status: { in: [...OPEN] } };
    return Promise.all([
      this.db.obligation.groupBy({
        by: ['status'],
        where: liveObligations(organizationId, s),
        _count: { _all: true },
        _sum: { amount: true, balance: true },
      }),
      this.db.obligation.aggregate({
        where: { ...open, due_date: { lt: today } },
        _count: { _all: true },
        _sum: { balance: true },
        _min: { due_date: true },
      }),
      this.db.obligation.aggregate({
        where: { ...open, due_date: { gte: today, lte: addDays(today, soonDays) } },
        _count: { _all: true },
        _sum: { balance: true },
        _min: { due_date: true },
      }),
      this.db.obligation.findFirst({
        where: { ...liveObligations(organizationId, s), status: 'RETURNED' },
        orderBy: { updated_at: 'asc' },
        select: { code: true },
      }),
      this.db.obligation.findMany({
        where: { ...open, due_date: { gte: today } },
        orderBy: [{ due_date: 'asc' }, { id: 'asc' }],
        take: 4,
        select: { id: true, code: true, due_date: true, balance: true, project: company },
      }),
    ]);
  }

  audits(organizationId: bigint, s: DataScope, today: Date) {
    const findings = { organization_id: organizationId, status: 'OPEN' as const, audit: auditScope(s) };
    // Audits are never soft-deleted.
    const openAudits = { ...audits(organizationId, s), status: 'OPEN' as const };
    return Promise.all([
      this.db.auditFinding.count({ where: findings }),
      this.db.auditFinding.count({ where: { ...findings, due_date: { lt: today } } }),
      this.db.audit.count({ where: openAudits }),
      this.db.audit.findMany({
        where: openAudits,
        orderBy: { visit_date: 'asc' },
        take: NAMES,
        select: { project: { select: { name: true } } },
      }),
      this.db.project.findMany({
        where: { ...liveProjects(organizationId, s), status: { in: REGISTERED } },
        select: { id: true, name: true },
      }),
    ]);
  }

  linkedComplaints(organizationId: bigint, s: DataScope) {
    const where = { ...liveComplaints(organizationId, s), status: { in: OPEN_COMPLAINTS }, project_id: { not: null } };
    return Promise.all([
      this.db.complaint.count({ where }),
      this.db.complaint.findFirst({ where, orderBy: { due_date: 'asc' }, select: { id: true, code: true } }),
    ]);
  }

  failedMessages(organizationId: bigint, s: DataScope) {
    return this.db.outboundMessage.aggregate({
      where: { organization_id: organizationId, ...messageScope(s), status: 'FAILED' },
      _count: { _all: true },
      _min: { updated_at: true },
    });
  }

  // ── "ວຽກຂອງຂ້ອຍ" sources ──────────────────────────────────────────────────

  overdueObligations(organizationId: bigint, s: DataScope, today: Date) {
    return this.db.obligation.findMany({
      where: { ...liveObligations(organizationId, s), status: { in: CHASED }, due_date: { lt: today } },
      orderBy: { due_date: 'asc' },
      take: TASK_LIMIT,
      select: { id: true, code: true, status: true, due_date: true, balance: true, project: company },
    });
  }

  returnedObligations(organizationId: bigint, s: DataScope) {
    return this.db.obligation.findMany({
      where: { ...liveObligations(organizationId, s), status: 'RETURNED' },
      orderBy: { updated_at: 'asc' },
      take: TASK_LIMIT,
      select: { id: true, code: true, amount: true, updated_at: true, project: company },
    });
  }

  /** Registrations sent back for fixing: how many, and the oldest one. */
  returnedProjectFigures(organizationId: bigint, s: DataScope) {
    const where = { ...liveProjects(organizationId, s), status: 'RETURNED' as const };
    return Promise.all([
      this.db.project.count({ where }),
      this.db.project.findFirst({ where, orderBy: { updated_at: 'asc' }, select: { code: true } }),
    ]);
  }

  returnedProjects(organizationId: bigint, s: DataScope) {
    return this.db.project.findMany({
      where: { ...liveProjects(organizationId, s), status: 'RETURNED' },
      orderBy: { updated_at: 'asc' },
      take: TASK_LIMIT,
      select: { id: true, code: true, name: true, updated_at: true },
    });
  }

  /** Payments to check — never the ones this user recorded (segregation of duties). */
  paymentsToVerify(organizationId: bigint, s: DataScope, userId: bigint) {
    return this.db.payment.findMany({
      where: { ...livePayments(organizationId, s), status: 'PENDING_VERIFY', OR: [{ created_by: null }, { created_by: { not: userId } }] },
      orderBy: { created_at: 'asc' },
      take: TASK_LIMIT,
      select: { id: true, code: true, amount: true, created_at: true, company: { select: { name: true } } },
    });
  }

  paymentsNeedingEvidence(organizationId: bigint, s: DataScope) {
    return this.db.payment.findMany({
      where: { ...livePayments(organizationId, s), status: 'NEED_EVIDENCE' },
      orderBy: { updated_at: 'asc' },
      take: TASK_LIMIT,
      select: { id: true, code: true, amount: true, updated_at: true, company: { select: { name: true } } },
    });
  }

  myOpenAudits(organizationId: bigint, userId: bigint) {
    return this.db.audit.findMany({
      where: { organization_id: organizationId, status: 'OPEN', OR: [{ lead_id: userId }, { members: { some: { user_id: userId } } }] },
      orderBy: { visit_date: 'asc' },
      take: TASK_LIMIT,
      select: { id: true, code: true, type: true, visit_date: true, due_date: true, created_at: true, project: { select: { name: true } } },
    });
  }

  actionableComplaints(organizationId: bigint, s: DataScope) {
    return this.db.complaint.findMany({
      where: { ...liveComplaints(organizationId, s), status: { in: ACTIONABLE } },
      orderBy: { due_date: 'asc' },
      take: TASK_LIMIT * 2,
      select: {
        id: true,
        code: true,
        title: true,
        status: true,
        officer_id: true,
        received_date: true,
        due_date: true,
        decided_at: true,
      },
    });
  }
}

export const dashboardRepository = new DashboardRepository();
