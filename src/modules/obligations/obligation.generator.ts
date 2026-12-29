import { type BranchScopeService, branchScopeService } from '@/modules/branches/branch-scope.service';
import { logger } from '@/config/logger';
import { todayUtc } from '@/common/utils/date-only';
import { withTransaction } from '@/infra/prisma';
import { notifyUsers } from '@/modules/notifications/notification.service';
import { emitDataChanged } from '@/common/realtime/data-changed';
import { type CycleSchedule, type ObligationRepository, obligationRepository } from '@/modules/obligations/obligation.repository';
import { type ObligationCycleService, obligationCycleService } from '@/modules/obligations/obligation-cycle.service';
import { cycleAmount, scheduleStopOf, startsBeforeStop } from '@/modules/obligations/obligation.rules';
import { type StaffRepository, staffRepository } from '@/common/people/staff.repository';

const AUTO = { action: 'AUTO_CREATE', actorId: null } as const;

/**
 * Automatic cycles (ANALYSIS §9.2): once a project's first obligation is approved, every next
 * cycle of its section-5 frequency is created on the day the cycle begins — already NOTIFIED,
 * since the head approved the amount with the first one. Missed cycles are caught up; the
 * watermark compare-and-swap means a cycle is created once even with several replicas.
 */
export class ObligationGenerator {
  constructor(
    private readonly repo: Pick<ObligationRepository, 'dueSchedules'> = obligationRepository,
    private readonly staff: Pick<StaffRepository, 'withPermission'> = staffRepository,
    private readonly cycles: Pick<ObligationCycleService, 'after' | 'create'> = obligationCycleService,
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

  private async catchUp(s: CycleSchedule, today: Date, now: Date): Promise<number> {
    if (cycleAmount(s.amount, s.frequency) <= 0n || !s.last_generated_to) return 0;
    let last = s.last_generated_to;
    let created = 0;
    const stop = scheduleStopOf(s);
    for (;;) {
      const cycle = await this.cycles.after(s, last);
      // Not begun yet, or past the business licence expiry / project end (renewing it resumes the catch-up).
      if (cycle.start > today || !startsBeforeStop(cycle.start, stop)) break;
      const from = last;
      const ob = await withTransaction((tx) => this.cycles.create(tx, s, from, cycle, AUTO, now));
      if (!ob) break; // another run is on this schedule
      last = cycle.end;
      created++;
      await this.notify(s, ob);
    }
    return created;
  }

  /** In-app note to the tracking staff: a new obligation is out. */
  private async notify(s: CycleSchedule, o: { id: bigint; code: string }) {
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
const INTERVAL_MS = 60_000;
const FIRST_RUN_MS = 10_000;
// const INTERVAL_MS = 60 * 60_000;
// const FIRST_RUN_MS = 45_000;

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
