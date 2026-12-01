import { buildMessage, channelsFrom, currentOffset, daysUntil, offsetsFor } from '@/modules/reminders/reminder.rules';

describe('reminder rules', () => {
  it('builds the reminder points from the section-5 lead time', () => {
    expect(offsetsFor(30)).toEqual([30, 15, 7, 0, -1]);
    expect(offsetsFor(15)).toEqual([15, 7, 0, -1]);
    expect(offsetsFor(7)).toEqual([7, 0, -1]);
    expect(offsetsFor(undefined)).toEqual([15, 7, 0, -1]);
  });

  it('picks the latest point already reached (a missed run sends one, not a burst)', () => {
    const pts = [30, 15, 7, 0, -1];
    expect(currentOffset(45, pts)).toBeNull();
    expect(currentOffset(30, pts)).toBe(30);
    expect(currentOffset(20, pts)).toBe(30);
    expect(currentOffset(10, pts)).toBe(15);
    expect(currentOffset(3, pts)).toBe(7);
    expect(currentOffset(0, pts)).toBe(0);
    expect(currentOffset(-1, pts)).toBe(-1);
    expect(currentOffset(-40, pts)).toBe(-1);
  });

  it('counts whole days between UTC midnights', () => {
    const d = (s: string) => new Date(`${s}T00:00:00.000Z`);
    expect(daysUntil(d('2026-12-16'), d('2026-12-01'))).toBe(15);
    expect(daysUntil(d('2026-11-30'), d('2026-12-01'))).toBe(-1);
  });

  it('keeps known channels and falls back to email + app', () => {
    expect(channelsFrom(['EMAIL', 'SMS', 'FAX'])).toEqual(['EMAIL', 'SMS']);
    expect(channelsFrom(undefined)).toEqual(['EMAIL', 'APP']);
    expect(channelsFrom([])).toEqual(['EMAIL', 'APP']);
  });

  it('words the message by how far the due date is', () => {
    const base = { code: 'OB-1', company: 'A', type: 'T', balance: 1000n, due: new Date('2026-12-16T00:00:00Z') };
    expect(buildMessage({ ...base, daysToDue: 15 }).short).toContain('ເຫຼືອ 15 ມື້');
    expect(buildMessage({ ...base, daysToDue: 0 }).short).toContain('ຄົບກຳນົດມື້ນີ້');
    expect(buildMessage({ ...base, daysToDue: -3 }).short).toContain('ເກີນກຳນົດ 3 ມື້');
  });
});
