import { describe, expect, it } from '@jest/globals';
import { aging, agingBucketOf, eventOf, extraCycles, lastMonths, monthBars, monthRange, payTermsOf, type PrepaySchedule, prepayOptions, reasonOf } from './payment.rules';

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

describe('prepayment rules', () => {
  const schedule = (over: Partial<PrepaySchedule> = {}): PrepaySchedule => ({
    frequency: 'MONTHLY',
    amount: 5_000_000n,
    last_generated_to: d('2026-12-31'),
    end_date: null,
    project: { status: 'ACTIVE' },
    ...over,
  });

  const dec = { start: d('2026-12-01'), end: d('2026-12-31') };

  it('counts the cycles bought after the current one', () => {
    expect(extraCycles(6, 'MONTHLY')).toBe(5);
    expect(extraCycles(12, 'MONTHLY')).toBe(11);
    expect(extraCycles(6, 'QUARTERLY')).toBe(1);
    expect(extraCycles(12, 'QUARTERLY')).toBe(3);
    expect(extraCycles(6, 'YEARLY')).toBeNull();
    expect(extraCycles(12, 'YEARLY')).toBeNull(); // one yearly cycle = this obligation only
  });

  it('offers 6 and 12 months on the latest monthly cycle', () => {
    expect(prepayOptions(dec, schedule())).toEqual([6, 12]);
  });

  it('offers nothing when later cycles exist, the project is not active, or there is no amount', () => {
    expect(prepayOptions({ start: d('2026-11-01'), end: d('2026-11-30') }, schedule())).toEqual([]);
    expect(prepayOptions(dec, schedule({ project: { status: 'SUSPENDED' } }))).toEqual([]);
    expect(prepayOptions(dec, schedule({ amount: 0n }))).toEqual([]);
    expect(prepayOptions(dec, null)).toEqual([]);
  });

  it('drops a choice whose last cycle would start after the schedule ends', () => {
    // 6 months = Jan–May 2027 more; 12 months would need a cycle starting Nov 2027.
    expect(prepayOptions(dec, schedule({ end_date: d('2027-06-30') }))).toEqual([6]);
  });

  it('offers 6 and 12 months on a whole quarter, none on a yearly cycle', () => {
    const q4 = { start: d('2026-10-01'), end: d('2026-12-31') };
    expect(prepayOptions(q4, schedule({ frequency: 'QUARTERLY' }))).toEqual([6, 12]);
    expect(prepayOptions({ start: d('2026-01-01'), end: d('2026-12-31') }, schedule({ frequency: 'YEARLY' }))).toEqual([]);
  });

  it('offers nothing when the obligation is not one whole cycle of the schedule', () => {
    // a one-month obligation on a quarterly schedule: "6 months" would really be 4
    expect(prepayOptions(dec, schedule({ frequency: 'QUARTERLY' }))).toEqual([]);
  });
});

describe('payTermsOf', () => {
  it('reads section 5', () => {
    expect(payTermsOf({ pay_channel: 'BANK_TRANSFER', bank: 'LDB', plan_months: 6 })).toEqual({
      channel: 'BANK_TRANSFER',
      bank: 'LDB',
      plan_months: 6,
    });
  });
  it('drops the bank when the channel has none', () => {
    expect(payTermsOf({ pay_channel: 'TAXRIS', bank: 'BCEL' })).toEqual({ channel: 'TAXRIS', bank: null, plan_months: null });
  });
  it('falls back on the old pay_method', () => {
    expect(payTermsOf({ pay_method: 'CASH' }).channel).toBe('CASH');
    expect(payTermsOf({ pay_method: 'ONLINE', bank: 'JDB' })).toMatchObject({ channel: 'BANK_TRANSFER', bank: 'JDB' });
  });
  it('is empty without settings', () => {
    expect(payTermsOf(null)).toEqual({ channel: null, bank: null, plan_months: null });
    expect(payTermsOf({ pay_channel: 'OTHER', bank: 'XYZ' })).toEqual({ channel: null, bank: null, plan_months: null });
  });
});
