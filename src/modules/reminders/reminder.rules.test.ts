import {
  buildMessage,
  channelsAt,
  channelsFrom,
  currentOffset,
  daysUntil,
  isSendingTime,
  pointsFor,
} from '@/modules/reminders/reminder.rules';
import { DEFAULT_RULES, rulesProblems, withDefaults } from '@/modules/reminders/reminder-settings.rules';

describe('reminder rules', () => {
  it('takes the active points, with lead times cut to the business section 6', () => {
    expect(pointsFor(DEFAULT_RULES, 30)).toEqual([30, 15, 7, -1]);
    expect(pointsFor(DEFAULT_RULES, 15)).toEqual([15, 7, -1]);
    expect(pointsFor(DEFAULT_RULES, undefined)).toEqual([15, 7, -1]);
    const all = DEFAULT_RULES.map((r) => ({ ...r, is_active: true }));
    expect(pointsFor(all, 7)).toEqual([7, -1, -7]);
  });

  it('picks the latest point already reached (a missed run sends one, not a burst)', () => {
    const pts = [30, 15, 7, -1, -7];
    expect(currentOffset(45, pts)).toBeNull();
    expect(currentOffset(30, pts)).toBe(30);
    expect(currentOffset(20, pts)).toBe(30);
    expect(currentOffset(10, pts)).toBe(15);
    expect(currentOffset(0, pts)).toBe(7);
    expect(currentOffset(-1, pts)).toBe(-1);
    expect(currentOffset(-40, pts)).toBe(-7);
  });

  it('counts whole days between UTC midnights', () => {
    const d = (s: string) => new Date(`${s}T00:00:00.000Z`);
    expect(daysUntil(d('2026-12-16'), d('2026-12-01'))).toBe(15);
    expect(daysUntil(d('2026-11-30'), d('2026-12-01'))).toBe(-1);
  });

  it('keeps known channels and falls back to email + app', () => {
    expect(channelsFrom(['EMAIL', 'SMS', 'FAX'])).toEqual(['EMAIL', 'SMS']);
    expect(channelsFrom(undefined)).toEqual(['EMAIL', 'APP']);
  });

  it('sends SMS / email only when both the rule and the business allow it', () => {
    expect(channelsAt(['EMAIL', 'SMS', 'APP'], ['EMAIL'])).toEqual(['EMAIL', 'APP']);
    expect(channelsAt(['EMAIL', 'WHATSAPP'], ['SMS'])).toEqual(['WHATSAPP']);
  });

  it('sends from 08:00 Lao time', () => {
    expect(isSendingTime(new Date('2026-12-14T00:30:00Z'))).toBe(false);
    expect(isSendingTime(new Date('2026-12-14T01:00:00Z'))).toBe(true);
  });

  it('words the message with the rule template', () => {
    const base = { code: 'OB-1', company: 'A', type: 'T', balance: 1000n, due: new Date('2026-12-16T00:00:00Z') };
    expect(buildMessage({ ...base, daysToDue: 15 }, 'BEFORE_DUE').short).toContain('ເຫຼືອ 15 ມື້');
    expect(buildMessage({ ...base, daysToDue: -3 }, 'OVERDUE').short).toContain('ເກີນກຳນົດ 3 ມື້');
    expect(buildMessage({ ...base, daysToDue: 7 }, 'NEAR_DUE').subject).toBe('ໃກ້ຄົບກຳນົດ: ພັນທະ OB-1 — 16/12/2026');
  });
});

describe('reminder settings', () => {
  it('needs a channel on every active point and each point once', () => {
    expect(rulesProblems(DEFAULT_RULES)).toEqual([]);
    expect(rulesProblems([{ ...DEFAULT_RULES[0]!, channels: [] }])).toHaveLength(1);
    expect(rulesProblems([DEFAULT_RULES[0]!, DEFAULT_RULES[0]!])).toHaveLength(1);
  });

  it('fills the points that were not saved with the defaults', () => {
    const saved = [{ ...DEFAULT_RULES[4]!, is_active: true }];
    const rules = withDefaults(saved);
    expect(rules.map((r) => r.offset_days)).toEqual([30, 15, 7, -1, -7]);
    expect(rules[4]!.is_active).toBe(true);
  });
});
