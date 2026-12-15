import { describe, expect, it } from '@jest/globals';
import { coverage, inCycle, lockedChange, periodStatus, planCycles, plansOverlap } from '@/modules/periods/period.rules';

const d = (s: string) => new Date(`${s}T00:00:00Z`);
const iso = (x: Date) => x.toISOString().slice(0, 10);
const base = { fiscal_year: 2027, due_day: 20, annual_deadline: d('2028-01-31') };

describe('planCycles', () => {
  it('makes 12 monthly cycles due on the day of their own month', () => {
    const c = planCycles({ ...base, frequency: 'MONTHLY' });
    expect(c).toHaveLength(12);
    expect(c[0]).toMatchObject({ name: 'ງວດມັງກອນ 2027' });
    expect([iso(c[1]!.start), iso(c[1]!.end), iso(c[1]!.due)]).toEqual(['2027-02-01', '2027-02-28', '2027-02-20']);
  });
  it('clamps the due day to a short month', () => {
    const c = planCycles({ ...base, frequency: 'MONTHLY', due_day: 31 });
    expect(iso(c[1]!.due)).toBe('2027-02-28');
  });
  it('makes quarters due in their last month', () => {
    const c = planCycles({ ...base, frequency: 'QUARTERLY' });
    expect(c).toHaveLength(4);
    expect([c[0]!.name, iso(c[0]!.end), iso(c[0]!.due)]).toEqual(['ງວດໄຕມາດ 1 / 2027', '2027-03-31', '2027-03-20']);
  });
  it('dues the yearly cycle on the annual deadline', () => {
    const [y] = planCycles({ ...base, frequency: 'YEARLY' });
    expect([iso(y!.start), iso(y!.end), iso(y!.due)]).toEqual(['2027-01-01', '2027-12-31', '2028-01-31']);
  });
});

describe('plansOverlap / lockedChange', () => {
  const a = { fiscal_year: 2027, frequency: 'MONTHLY' as const, sectors: ['ENERGY' as const, 'MINING' as const] };
  it('overlaps on the same year, cycle and a shared sector', () => {
    expect(plansOverlap(a, { ...a, sectors: ['MINING'] })).toBe(true);
    expect(plansOverlap(a, { ...a, sectors: ['FACTORY'] })).toBe(false);
    expect(plansOverlap(a, { ...a, frequency: 'QUARTERLY' })).toBe(false);
  });
  it('locks year and cycle once published', () => {
    expect(lockedChange('ACTIVE', a, { ...a, fiscal_year: 2028 })).toBe(true);
    expect(lockedChange('DRAFT', a, { ...a, fiscal_year: 2028 })).toBe(false);
    expect(lockedChange('ACTIVE', a, a)).toBe(false);
  });
});

describe('periodStatus', () => {
  const p = { planStatus: 'ACTIVE' as const, closedAt: null, due: d('2026-12-20'), graceDays: 5, left: 2 };
  it('is a draft while the plan is', () => expect(periodStatus({ ...p, planStatus: 'DRAFT' }, d('2026-12-01'))).toBe('draft'));
  it('is closed once closed', () => expect(periodStatus({ ...p, closedAt: new Date() }, d('2027-02-01'))).toBe('closed'));
  it('stays open within the grace days', () => expect(periodStatus(p, d('2026-12-25'))).toBe('open'));
  it('is overdue after the grace days with money owed', () => {
    expect(periodStatus(p, d('2026-12-26'))).toBe('overdue');
    expect(periodStatus({ ...p, left: 0 }, d('2026-12-26'))).toBe('open');
  });
});

describe('inCycle / coverage', () => {
  const c = { frequency: 'MONTHLY' as const, sectors: ['ENERGY' as const], start: d('2026-12-01'), end: d('2026-12-31') };
  it('matches cycle, sector and period start', () => {
    expect(inCycle({ frequency: 'MONTHLY', sector: 'ENERGY', period_start: d('2026-12-01') }, c)).toBe(true);
    expect(inCycle({ frequency: 'MONTHLY', sector: 'MINING', period_start: d('2026-12-01') }, c)).toBe(false);
    expect(inCycle({ frequency: 'MONTHLY', sector: 'ENERGY', period_start: d('2027-01-01') }, c)).toBe(false);
  });
  it('counts paid (closed) businesses and sums the money', () => {
    expect(
      coverage([
        { status: 'CLOSED', amount: 100n, paid_total: 100n },
        { status: 'COLLECTING', amount: 50n, paid_total: 10n },
      ]),
    ).toEqual({ covered: 2, paid: 1, left: 1, expected: 150n, received: 110n });
  });
});
