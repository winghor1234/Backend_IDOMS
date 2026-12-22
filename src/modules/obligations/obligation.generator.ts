import { type PeriodService, periodService } from '@/modules/periods/period.service';
import { type BranchScopeService, branchScopeService } from '@/modules/branches/branch-scope.service';
import { logger } from '@/config/logger';
import { formatDocumentNo, nextDocumentNo } from '@/common/sequence/document-number';
import { todayUtc } from '@/common/utils/date-only';
import { withTransaction } from '@/infra/prisma';
import { notifyUsers } from '@/modules/notifications/notification.service';
import { emitDataChanged } from '@/common/realtime/data-changed';
import { type ObligationRepository, obligationRepository } from '@/modules/obligations/obligation.repository';
import { cycleAmount, cycleFrom, dayAfter, periodKeyOf } from '@/modules/obligations/obligation.rules';
import { type StaffRepository, staffRepository } from '@/common/people/staff.repository';

type DueSchedule = Awaited<ReturnType<ObligationRepository['dueSchedules']>>[number];

/**
 * Automatic cycles (ANALYSIS §9.2): once a project's first obligation is approved, every next
 * cycle of its section-5 frequency is created on the day the cycle begins — already NOTIFIED,
 * since the head approved the amount with the first one. Missed cycles are caught up; the
 * watermark compare-and-swap means a cycle is created once even with several replicas.
 */
export class ObligationGenerator {
  constructor(
    private readonly repo: ObligationRepository = obligationRepository,
    private readonly staff: Pick<StaffRepository, 'withPermission'> = staffRepository,
    private readonly periods: Pick<PeriodService, 'dueFor'> = periodService,
    private readonly scopes: Pick<BranchScopeService, 'whoSees'> = branchScopeService,
  ) {}

  /** Create every cycle that has begun by `now`. Returns how many were created. */
  async run(now: Date = new Date()): Promise<number> {
    const today = todayUtc(now);
    let created = 0;
    for (const s of await this.repo.dueSchedules(today)) {
      try {
        created += await this.catchUp(s, today, now);
      } catch (err) {
        logger.error({ err, schedule: s.id.toString() }, 'automatic obligation failed');
      }
    }
    return created;
  }

  private async catchUp(s: DueSchedule, today: Date, now: Date): Promise<number> {
    const amount = cycleAmount(s.amount, s.frequency);
    if (amount <= 0n || !s.last_generated_to) return 0;
    const dueDay = s.due_day ?? s.obligation_type.default_due_day;
    let last = s.last_generated_to;
    let created = 0;
    for (let start = dayAfter(last); start <= today && (!s.end_date || start <= s.end_date); start = dayAfter(last)) {
      const planned = cycleFrom(start, s.frequency, dueDay);
      // An active period of the department sets the due date; otherwise the project's own schedule.
      const set = await this.periods.dueFor(s.organization_id, s.project.sector, s.frequency, planned.start);
      const cycle = set ? { ...planned, due: set.due } : planned;
      const from = last;
      const ob = await withTransaction(async (tx) => {
        const repo = this.repo.withDb(tx);
        if (!(await repo.advanceSchedule(s.id, from, cycle.end))) return null;
        const key = periodKeyOf(cycle.start);
        const o = await repo.create({
          organization_id: s.organization_id,
          code: formatDocumentNo('OB', await nextDocumentNo(tx, s.organization_id, 'OB', key), key),
          project_id: s.project_id,
          obligation_type_id: s.obligation_type_id,
          schedule_id: s.id,
          period_start: cycle.start,
          period_end: cycle.end,
          due_date: cycle.due,
          amount,
          balance: amount,
          status: 'NOTIFIED',
          approved_at: now,
          notified_at: now,
        });
        await repo.addHistory({ obligation_id: o.id, from_status: null, to_status: 'NOTIFIED', action: 'AUTO_CREATE', actor_id: null });
        return o;
      });
      if (!ob) break; // another run is on this schedule
      last = cycle.end;
      created++;
      await this.notify(s, ob);
    }
    return created;
  }

  /** In-app note to the tracking staff: a new obligation is out. */
  private async notify(s: DueSchedule, o: { id: bigint; code: string }) {
    emitDataChanged(s.organization_id, 'obligations');
    const holders = await this.staff.withPermission(s.organization_id, 'obligations.manage');
    const staff = await this.scopes.whoSees(s.organization_id, 'obligation', o.id, holders);
    notifyUsers(
      staff.map((userId) => ({
        organizationId: s.organization_id,
        userId,
        type: 'obligation.auto_created',
        title: `ສ້າງພັນທະອັດຕະໂນມັດ ${o.code}`,
        body: s.project.company.name,
        link: `/obligations/${o.id}`,
      })),
    );
  }
}

export const obligationGenerator = new ObligationGenerator();

/** Hourly, so a new cycle is created within an hour of midnight whatever the boot time. */
const INTERVAL_MS = 60 * 60_000;
const FIRST_RUN_MS = 45_000;

/** Start the timer (`unref`: never holds the process open on shutdown). */
export function startObligationGenerator(): NodeJS.Timeout {
  const tick = () => {
    obligationGenerator
      .run()
      .then((n) => n && logger.info({ created: n }, 'automatic obligations created'))
      .catch((err) => logger.error({ err }, 'automatic obligations failed'));
  };
  setTimeout(tick, FIRST_RUN_MS).unref();
  const timer = setInterval(tick, INTERVAL_MS);
  timer.unref();
  return timer;
}
