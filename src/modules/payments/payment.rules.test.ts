import { describe, expect, it } from '@jest/globals';
import { aging, agingBucketOf, eventOf, lastMonths, monthBars, monthRange, reasonOf } from './payment.rules';

const d = (iso: string) => new Date(`${iso}T00:00:00Z`);

describe('payment rules', () => {
  it('lists the last months oldest first, across a year end', () => {
    expect(lastMonths(d('2027-02-10'), 4)).toEqual(['2026-11', '2026-12', '2027-01', '2027-02']);
  });

  it('gives the [from, to) range of a month', () => {
    expect(monthRange('2026-12')).toEqual({ from: d('2026-12-01'), to: d('2027-01-01') });
  });

  it('puts verified money in its verify month and pending money in its record month', () => {
    const bars = monthBars(
      ['2026-11', '2026-12'],
      [
        { amount: 100n, status: 'VERIFIED', created_at: d('2026-10-30'), verified_at: d('2026-11-02') },
        { amount: 40n, status: 'PENDING_VERIFY', created_at: d('2026-12-01'), verified_at: null },
        { amount: 7n, status: 'REJECTED', created_at: d('2026-12-01'), verified_at: null },
      ],
    );
    expect(bars).toEqual([
      { month: '2026-11', received: 100n, pending: 0n },
      { month: '2026-12', received: 0n, pending: 40n },
    ]);
  });

  it('buckets open balances by days past due', () => {
    const today = d('2026-12-15');
    expect(agingBucketOf(d('2026-12-15'), today)).toBe('NOT_DUE');
    expect(agingBucketOf(d('2026-11-15'), today)).toBe('D1_30');
    expect(agingBucketOf(d('2026-09-16'), today)).toBe('D31_90');
    expect(agingBucketOf(d('2026-01-01'), today)).toBe('D90_PLUS');
    expect(aging([{ balance: 5n, due_date: d('2027-01-01') }, { balance: 3n, due_date: d('2027-01-02') }], today).NOT_DUE).toBe(8n);
  });

  it('reads the history event and reason from audit rows', () => {
    expect(eventOf('CREATE', null)).toBe('RECORDED');
    const changes = [
      { field: 'status', from: 'PENDING_VERIFY', to: 'REJECTED' },
      { field: 'reject_reason', from: null, to: 'ຍອດບໍ່ກົງ' },
    ];
    expect(eventOf('UPDATE', changes)).toBe('REJECTED');
    expect(reasonOf(changes)).toBe('ຍອດບໍ່ກົງ');
    expect(eventOf('UPDATE', [{ field: 'note', from: null, to: 'x' }])).toBeNull();
  });
});
