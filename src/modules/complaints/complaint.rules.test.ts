import { describe, expect, it } from '@jest/globals';
import { parseDate } from '@/common/utils/date-only';
import { byUrgency, canStep, dueDateOf, figuresOf, isLate, lastMonths, periodRange, statusAfter } from '@/modules/complaints/complaint.rules';

const d = parseDate;

describe('complaint rules', () => {
  it('sets the due date from the priority', () => {
    expect(dueDateOf(d('2026-12-08'), 'CRITICAL')).toEqual(d('2026-12-18'));
    expect(dueDateOf(d('2026-12-08'), 'LOW')).toEqual(d('2027-01-22'));
  });

  it('allows each step only from its statuses', () => {
    expect(canStep('receive', 'NEW')).toBe(true);
    expect(canStep('receive', 'RECEIVED')).toBe(false);
    expect(canStep('reject', 'INVESTIGATING')).toBe(false);
    expect(canStep('close', 'REJECTED')).toBe(true);
    expect(canStep('edit', 'CLOSED')).toBe(false);
  });

  it('moves to assigned only before assignment; a reassign keeps the status', () => {
    expect(statusAfter('assign', 'NEW')).toBe('ASSIGNED');
    expect(statusAfter('assign', 'INVESTIGATING')).toBe('INVESTIGATING');
    expect(statusAfter('resolve', 'INVESTIGATING')).toBe('RESOLVED');
  });

  it('is late only while open and past due', () => {
    expect(isLate('ASSIGNED', d('2026-12-01'), d('2026-12-08'))).toBe(true);
    expect(isLate('RESOLVED', d('2026-12-01'), d('2026-12-08'))).toBe(false);
    expect(isLate('NEW', d('2026-12-08'), d('2026-12-08'))).toBe(false);
  });

  it('orders by late, then priority, then due date', () => {
    const rows = [
      { code: 'a', late: false, priority: 'MEDIUM' as const, due_date: '2026-12-20' },
      { code: 'b', late: true, priority: 'LOW' as const, due_date: '2026-12-01' },
      { code: 'c', late: false, priority: 'CRITICAL' as const, due_date: '2026-12-30' },
    ];
    expect(rows.sort(byUrgency).map((r) => r.code)).toEqual(['b', 'c', 'a']);
  });

  it('works out the report period and months', () => {
    expect(periodRange('quarter', d('2026-12-08')).from).toEqual(d('2026-10-01'));
    expect(periodRange('month', d('2026-12-08')).from).toEqual(d('2026-12-01'));
    expect(periodRange('year', d('2026-12-08')).from).toEqual(d('2026-01-01'));
    expect(lastMonths(d('2026-02-10'), 3)).toEqual(['2025-12', '2026-01', '2026-02']);
  });

  it('counts done, on time and average days', () => {
    const f = figuresOf([
      { category: 'WATER', received_date: d('2026-12-01'), due_date: d('2026-12-11'), decided_at: new Date('2026-12-11T09:00:00Z') },
      { category: 'WATER', received_date: d('2026-12-01'), due_date: d('2026-12-11'), decided_at: new Date('2026-12-21T09:00:00Z') },
      { category: 'WATER', received_date: d('2026-12-05'), due_date: d('2026-12-15'), decided_at: null },
    ]);
    expect(f).toEqual({ received: 3, done: 2, on_time_pct: 50, avg_days: 15 });
  });
});
