import {
  currentCycle,
  cycleAmount,
  cycleFrom,
  dayAfter,
  followUpBlock,
  isEditable,
  isOverdue,
  objectionTakeOff,
  periodKeyOf,
  stageOf,
} from '@/modules/obligations/obligation.rules';

describe('obligation rules', () => {
  it('maps every status to the prototype pipeline stage', () => {
    expect(stageOf('DRAFT')).toBe(0);
    expect(stageOf('RETURNED')).toBe(0);
    expect(stageOf('REVIEW')).toBe(1);
    expect(stageOf('NOTIFIED')).toBe(2);
    expect(stageOf('COLLECTING')).toBe(3);
    expect(stageOf('ESCALATED')).toBe(3);
    expect(stageOf('VERIFYING')).toBe(4);
    expect(stageOf('CLOSED')).toBe(5);
    expect(stageOf('CANCELLED')).toBeNull();
  });

  it('is editable only before the notice goes out', () => {
    expect(isEditable('DRAFT')).toBe(true);
    expect(isEditable('RETURNED')).toBe(true);
    expect(isEditable('REVIEW')).toBe(false);
    expect(isEditable('NOTIFIED')).toBe(false);
  });

  it('is overdue only while money is still owed', () => {
    const today = new Date('2026-11-30T10:00:00Z');
    const past = new Date('2026-11-29T00:00:00Z');
    expect(isOverdue('NOTIFIED', past, today)).toBe(true);
    expect(isOverdue('DRAFT', past, today)).toBe(false);
    expect(isOverdue('CLOSED', past, today)).toBe(false);
    expect(isOverdue('NOTIFIED', new Date('2026-11-30T00:00:00Z'), today)).toBe(false);
  });

  const day = (d: Date) => d.toISOString().slice(0, 10);
  const cycle = (c: { start: Date; end: Date; due: Date }) => [day(c.start), day(c.end), day(c.due)];

  it('the current month, due on the type day of next month (clamped)', () => {
    expect(cycle(currentCycle(new Date('2026-01-20T00:00:00Z'), 'MONTHLY', 31))).toEqual(['2026-01-01', '2026-01-31', '2026-02-28']);
    expect(periodKeyOf(new Date('2026-11-30T00:00:00Z'))).toBe('2611');
  });

  it('quarters and years follow the calendar', () => {
    expect(cycle(currentCycle(new Date('2026-08-10T00:00:00Z'), 'QUARTERLY', 15))).toEqual(['2026-07-01', '2026-09-30', '2026-10-15']);
    expect(cycle(currentCycle(new Date('2026-08-10T00:00:00Z'), 'YEARLY', 15))).toEqual(['2026-01-01', '2026-12-31', '2027-01-15']);
  });

  it('chains cycles across a year end', () => {
    const dec = currentCycle(new Date('2026-12-05T00:00:00Z'), 'MONTHLY', 15);
    const next = cycleFrom(dayAfter(dec.end), 'MONTHLY', 15);
    expect(cycle(next)).toEqual(['2027-01-01', '2027-01-31', '2027-02-15']);
    expect(cycle(cycleFrom(dayAfter(next.end), 'QUARTERLY', 15))).toEqual(['2027-02-01', '2027-04-30', '2027-05-15']);
  });

  it('a cycle owes the monthly amount once per month', () => {
    expect(cycleAmount(5_000_000n, 'MONTHLY')).toBe(5_000_000n);
    expect(cycleAmount(5_000_000n, 'QUARTERLY')).toBe(15_000_000n);
    expect(cycleAmount(5_000_000n, 'YEARLY')).toBe(60_000_000n);
  });

  it('an approved objection takes off the right amount', () => {
    expect(objectionTakeOff('WAIVER', null, 900n)).toBe(900n);
    expect(objectionTakeOff('EXTENSION', 500n, 900n)).toBe(0n);
    expect(objectionTakeOff('REDUCTION', 300n, 900n)).toBe(300n);
    expect(objectionTakeOff('OBJECTION', 5_000n, 900n)).toBe(900n);
  });
});

describe('followUpBlock', () => {
  const today = new Date('2026-12-14T00:00:00Z');

  it('allows a follow-up on the chase list, with or without a next date', () => {
    expect(followUpBlock('NOTIFIED', undefined, today)).toBeNull();
    expect(followUpBlock('COLLECTING', today, today)).toBeNull();
    expect(followUpBlock('ESCALATED', new Date('2026-12-20T00:00:00Z'), today)).toBeNull();
  });

  it('refuses statuses that are not being chased', () => {
    for (const s of ['DRAFT', 'REVIEW', 'OBJECTION', 'VERIFYING', 'CLOSED', 'CANCELLED'] as const) {
      expect(followUpBlock(s, undefined, today)).toBe('status');
    }
  });

  it('refuses a next follow-up in the past', () => {
    expect(followUpBlock('COLLECTING', new Date('2026-12-13T00:00:00Z'), today)).toBe('past_date');
  });
});
