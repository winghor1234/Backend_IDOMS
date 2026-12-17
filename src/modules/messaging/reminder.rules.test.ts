import { businessChannels, channelsAt, currentPoint, daysUntil, isRunTime, pointsFor } from '@/modules/messaging/reminder.rules';

const rule = (offset_days: number) => ({ offset_days, channels: ['SMS' as const] });
const RULES = [rule(30), rule(7), rule(1), rule(-3), rule(-14)];

describe('reminder rules', () => {
  it('cuts lead times to the business section 6, keeps the late points', () => {
    expect(pointsFor(RULES, 15).map((r) => r.offset_days)).toEqual([7, 1, -3, -14]);
    expect(pointsFor(RULES, undefined)).toHaveLength(5);
  });

  it('picks the latest point already reached (a missed run sends one, not a burst)', () => {
    expect(currentPoint(45, RULES)).toBeNull();
    expect(currentPoint(30, RULES)?.offset_days).toBe(30);
    expect(currentPoint(10, RULES)?.offset_days).toBe(30);
    expect(currentPoint(0, RULES)?.offset_days).toBe(1);
    expect(currentPoint(-5, RULES)?.offset_days).toBe(-3);
    expect(currentPoint(-40, RULES)?.offset_days).toBe(-14);
  });

  it('counts whole days between UTC midnights', () => {
    const d = (s: string) => new Date(`${s}T00:00:00.000Z`);
    expect(daysUntil(d('2026-12-16'), d('2026-12-01'))).toBe(15);
    expect(daysUntil(d('2026-11-30'), d('2026-12-01'))).toBe(-1);
  });

  it('uses a rule channel only when the business allows it and it is switched on', () => {
    expect(businessChannels(['EMAIL', 'APP'])).toEqual(['EMAIL']);
    expect(businessChannels(undefined)).toEqual(['SMS', 'EMAIL']);
    expect(channelsAt(['SMS', 'EMAIL'], ['SMS', 'EMAIL'], ['EMAIL'])).toEqual(['EMAIL']);
    expect(channelsAt(['SMS'], ['EMAIL'], ['SMS', 'EMAIL'])).toEqual([]);
  });

  it('runs from 08:00 Lao time', () => {
    expect(isRunTime(new Date('2026-12-14T00:30:00Z'))).toBe(false);
    expect(isRunTime(new Date('2026-12-14T01:00:00Z'))).toBe(true);
  });
});
