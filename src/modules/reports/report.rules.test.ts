import { isChased, NO_KEY, sortGroups, split } from '@/modules/reports/report.rules';

describe('report rules', () => {
  const o = (status: Parameters<typeof split>[0]['status'], amount: number, paid: number) => ({
    status,
    amount: BigInt(amount),
    paid_total: BigInt(paid),
    balance: BigInt(amount - paid),
  });

  it('puts the balance in "outstanding" while owed, in "pending" while with finance', () => {
    expect(split(o('COLLECTING', 100, 30))).toEqual({ total: 100n, paid: 30n, pending: 0n, outstanding: 70n });
    expect(split(o('VERIFYING', 100, 30))).toEqual({ total: 100n, paid: 30n, pending: 70n, outstanding: 0n });
    expect(split(o('CLOSED', 100, 100))).toEqual({ total: 100n, paid: 100n, pending: 0n, outstanding: 0n });
  });

  it('counts a company as chased when collecting / escalated, or when its history says so', () => {
    expect(isChased('COLLECTING', false)).toBe(true);
    expect(isChased('ESCALATED', false)).toBe(true);
    expect(isChased('CLOSED', true)).toBe(true);
    expect(isChased('NOTIFIED', false)).toBe(false);
  });

  it('sorts biggest first and keeps OTHER / not-set last', () => {
    const sorted = sortGroups([
      { key: 'OTHER', total: 900n },
      { key: 'ENERGY', total: 10n },
      { key: NO_KEY, total: 999n },
      { key: 'MINING', total: 50n },
    ]).map((g) => g.key);
    expect(sorted.slice(0, 2)).toEqual(['MINING', 'ENERGY']);
    expect(sorted.slice(2).sort()).toEqual([NO_KEY, 'OTHER'].sort());
  });
});
