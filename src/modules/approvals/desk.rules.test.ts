import { decidedLate, monthRange, remindTargets } from '@/modules/approvals/desk.rules';

describe('desk rules', () => {
  it('monthRange covers exactly one calendar month (December rolls into January)', () => {
    const { from, to } = monthRange('2026-12');
    expect(from.toISOString()).toBe('2026-12-01T00:00:00.000Z');
    expect(to.toISOString()).toBe('2027-01-01T00:00:00.000Z');
  });

  it('a decision is late only when it came after a deadline', () => {
    const due = new Date('2026-12-10T00:00:00Z');
    expect(decidedLate({ due_at: due, decided_at: new Date('2026-12-11T00:00:00Z') })).toBe(true);
    expect(decidedLate({ due_at: due, decided_at: new Date('2026-12-09T00:00:00Z') })).toBe(false);
    expect(decidedLate({ due_at: null, decided_at: new Date() })).toBe(false);
  });

  it('reminds each decider once, never the submitter', () => {
    expect(remindTargets([1n, 2n, 2n, 3n], 3n)).toEqual([1n, 2n]);
  });
});
