import type { ComplaintStatus, ObligationStatus, ProjectStatus } from '@/generated/prisma/client';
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

  businesses(organizationId: bigint) {
    return this.db.project.count({ where: live(organizationId) });
  }

  obligations(organizationId: bigint, today: Date, soonDays: number) {
    const open = { ...live(organizationId), status: { in: [...OPEN] } };
    return Promise.all([
      this.db.obligation.groupBy({
        by: ['status'],
        where: live(organizationId),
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
        where: { ...live(organizationId), status: 'RETURNED' },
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

  audits(organizationId: bigint, today: Date) {
    const findings = { organization_id: organizationId, status: 'OPEN' as const };
    // Audits are never soft-deleted.
    const openAudits = { organization_id: organizationId, status: 'OPEN' as const };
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
        where: { ...live(organizationId), status: { in: REGISTERED } },
        select: { id: true, name: true },
      }),
    ]);
  }

  linkedComplaints(organizationId: bigint) {
    const where = { ...live(organizationId), status: { in: OPEN_COMPLAINTS }, project_id: { not: null } };
    return Promise.all([
      this.db.complaint.count({ where }),
      this.db.complaint.findFirst({ where, orderBy: { due_date: 'asc' }, select: { id: true, code: true } }),
    ]);
  }

  failedMessages(organizationId: bigint) {
    return this.db.outboundMessage.aggregate({
      where: { organization_id: organizationId, status: 'FAILED' },
      _count: { _all: true },
      _min: { updated_at: true },
    });
  }

  // ── "ວຽກຂອງຂ້ອຍ" sources ──────────────────────────────────────────────────

  overdueObligations(organizationId: bigint, today: Date) {
    return this.db.obligation.findMany({
      where: { ...live(organizationId), status: { in: CHASED }, due_date: { lt: today } },
      orderBy: { due_date: 'asc' },
      take: TASK_LIMIT,
      select: { id: true, code: true, status: true, due_date: true, balance: true, project: company },
    });
  }

  returnedObligations(organizationId: bigint) {
    return this.db.obligation.findMany({
      where: { ...live(organizationId), status: 'RETURNED' },
      orderBy: { updated_at: 'asc' },
      take: TASK_LIMIT,
      select: { id: true, code: true, amount: true, updated_at: true, project: company },
    });
  }

  returnedProjects(organizationId: bigint) {
    return this.db.project.findMany({
      where: { ...live(organizationId), status: 'RETURNED' },
      orderBy: { updated_at: 'asc' },
      take: TASK_LIMIT,
      select: { id: true, code: true, name: true, updated_at: true },
    });
  }

  /** Payments to check — never the ones this user recorded (segregation of duties). */
  paymentsToVerify(organizationId: bigint, userId: bigint) {
    return this.db.payment.findMany({
      where: { ...live(organizationId), status: 'PENDING_VERIFY', OR: [{ created_by: null }, { created_by: { not: userId } }] },
      orderBy: { created_at: 'asc' },
      take: TASK_LIMIT,
      select: { id: true, code: true, amount: true, created_at: true, company: { select: { name: true } } },
    });
  }

  paymentsNeedingEvidence(organizationId: bigint) {
    return this.db.payment.findMany({
      where: { ...live(organizationId), status: 'NEED_EVIDENCE' },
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

  actionableComplaints(organizationId: bigint) {
    return this.db.complaint.findMany({
      where: { ...live(organizationId), status: { in: ACTIONABLE } },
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
