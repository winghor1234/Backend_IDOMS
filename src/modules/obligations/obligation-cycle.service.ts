import type { Prisma } from '@/generated/prisma/client';
import { formatDocumentNo, nextDocumentNo } from '@/common/sequence/document-number';
import { type PeriodService, periodService } from '@/modules/periods/period.service';
import { type CycleSchedule, type ObligationRepository, obligationRepository } from '@/modules/obligations/obligation.repository';
import { type Cycle, cycleAmount, nextCycle, periodKeyOf, ruleOf } from '@/modules/obligations/obligation.rules';

/** Who made a cycle: the hourly generator (no actor) or a prepayment recorded by staff. */
export interface CycleOrigin {
  action: 'AUTO_CREATE' | 'PREPAY_CREATE';
  actorId: bigint | null;
}

/**
 * The cycles of a project's registration schedule, shared by the hourly generator and by
 * "ຈ່າຍລ່ວງໜ້າ" (prepayment). A cycle is born NOTIFIED — the head approved the amount with the
 * project's first obligation — and moving the watermark is a compare-and-swap, so a cycle is
 * created once whoever gets there first.
 */
export class ObligationCycleService {
  constructor(
    private readonly repo: ObligationRepository = obligationRepository,
    private readonly periods: Pick<PeriodService, 'dueFor'> = periodService,
  ) {}

  /**
   * The cycle after the one that ended on `last`. On calendar cycles an active period of the
   * department sets the due date; anchored cycles are due the day the next one starts.
   */
  async after(s: CycleSchedule, last: Date): Promise<Cycle> {
    const rule = ruleOf(s);
    const planned = nextCycle(rule, last);
    if (rule.anchor) return planned;
    const set = await this.periods.dueFor(s.organization_id, s.project.sector, s.frequency, planned.start);
    return set ? { ...planned, due: set.due } : planned;
  }

  /** Inside `tx`: take the watermark from `from` to the cycle's end and create it. Null when someone else moved it. */
  async create(tx: Prisma.TransactionClient, s: CycleSchedule, from: Date, cycle: Cycle, origin: CycleOrigin, now: Date) {
    const repo = this.repo.withDb(tx);
    if (!(await repo.advanceSchedule(s.id, from, cycle.end))) return null;
    const key = periodKeyOf(cycle.start);
    const amount = cycleAmount(s.amount, s.frequency);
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
      created_by: origin.actorId,
    });
    await repo.addHistory({
      obligation_id: o.id,
      from_status: null,
      to_status: 'NOTIFIED',
      action: origin.action,
      actor_id: origin.actorId,
    });
    return o;
  }
}

export const obligationCycleService = new ObligationCycleService();
