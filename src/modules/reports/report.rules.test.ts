import { describe, expect, it } from '@jest/globals';
import { addMessage, addObligation, addPayment, emptyMetrics, isExpired, mainBank, percent, rangeOf, rowsFor } from '@/modules/reports/report.rules';

const d = (s: string) => new Date(`${s}T00:00:00Z`);

describe('report rules', () => {
  it('turns a year or a quarter into date bounds', () => {
    expect(rangeOf(2026)).toEqual({ from: d('2026-01-01'), to: d('2026-12-31') });
    expect(rangeOf(2026, 1)).toEqual({ from: d('2026-01-01'), to: d('2026-03-31') });
    expect(rangeOf(2024, 1).to).toEqual(d('2024-03-31'));
    expect(rangeOf(2026, 4)).toEqual({ from: d('2026-10-01'), to: d('2026-12-31') });
  });

  it('splits obligations into paid / waiting / owed / overdue', () => {
    const m = emptyMetrics();
    const today = d('2026-12-18');
    addObligation(m, { status: 'CLOSED', amount: 100n, paid_total: 100n, balance: 0n, due_date: d('2026-11-01'), chased: 0 }, today);
    addObligation(m, { status: 'VERIFYING', amount: 50n, paid_total: 10n, balance: 40n, due_date: d('2026-12-01'), chased: 1 }, today);
    addObligation(m, { status: 'COLLECTING', amount: 80n, paid_total: 0n, balance: 80n, due_date: d('2026-11-28'), chased: 2 }, today);
    addObligation(m, { status: 'NOTIFIED', amount: 30n, paid_total: 0n, balance: 30n, due_date: d('2027-01-10'), chased: 0 }, today);
    expect([m.billed, m.paid, m.pending, m.owed]).toEqual([260n, 110n, 40n, 110n]);
    expect(m.chased).toBe(3);
    // the VERIFYING one is late too: its balance is still not in
    expect(m.overdue).toBe(120n);
    expect(m.overdue_days).toBe(20);
  });

  it('counts payments and messages that matter', () => {
    const m = emptyMetrics();
    addPayment(m, { status: 'VERIFIED', amount: 10n, bank: 'BCEL' });
    addPayment(m, { status: 'NEED_EVIDENCE', amount: 5n, bank: 'LDB' });
    addPayment(m, { status: 'VERIFIED', amount: 7n, bank: 'BCEL' });
    addPayment(m, { status: 'REJECTED', amount: 99n, bank: 'JDB' });
    expect([m.verified, m.verifying, mainBank(m.banks)]).toEqual([17n, 5n, 'BCEL']);
    addMessage(m, { status: 'SENT', channel: 'SMS' });
    addMessage(m, { status: 'FAILED', channel: 'EMAIL' });
    addMessage(m, { status: 'SCHEDULED', channel: 'SMS' });
    expect([m.sent, m.failed, [...m.channels]]).toEqual([2, 1, ['SMS', 'EMAIL']]);
  });

  it('keeps only late businesses in the overdue report', () => {
    const rows = [{ overdue: '0' }, { overdue: '5' }];
    expect(rowsFor('OVERDUE', rows)).toEqual([{ overdue: '5' }]);
    expect(rowsFor('OBLIGATION', rows)).toHaveLength(2);
  });

  it('rounds percents and expires old exports', () => {
    expect([percent(1n, 3n), percent(5, 0)]).toEqual([33, 0]);
    expect(isExpired(d('2026-11-01'), d('2026-12-18'))).toBe(true);
    expect(isExpired(d('2026-12-01'), d('2026-12-18'))).toBe(false);
  });
});
