import {
  addMonthsKeepDay,
  anchoredCycle,
  choiceCycle,
  cycleChoiceOf,
  cycleOn,
  isWholeCycle,
  nextCycle,
  type ScheduleCycles,
  scheduleStopOf,
  startsBeforeStop,
  watermarkBefore,
} from './obligation.rules';

const d = (s: string) => new Date(`${s}T00:00:00Z`);
const iso = (x: Date) => x.toISOString().slice(0, 10);
const span = (c: { start: Date; end: Date; due: Date }) => [iso(c.start), iso(c.end), iso(c.due)];

const schedule = (over: Partial<ScheduleCycles> = {}): ScheduleCycles => ({
  frequency: 'MONTHLY',
  due_day: 15,
  start_date: d('2026-12-26'),
  end_date: null,
  last_generated_to: null,
  calc_params: {},
  obligation_type: { default_due_day: 15 },
  project: { end_date: null, licenses: [] },
  ...over,
});

describe('anchored cycles (ວັນເລີ່ມນັບງວດ)', () => {
  it('keeps the anchor day, clamped to short months', () => {
    expect(iso(addMonthsKeepDay(d('2027-01-31'), 1))).toBe('2027-02-28');
    expect(iso(addMonthsKeepDay(d('2027-01-31'), 2))).toBe('2027-03-31');
  });

  it('runs 26 Dec → 26 Jan, due the day the next starts', () => {
    expect(span(anchoredCycle(d('2026-12-26'), 'MONTHLY', 0))).toEqual(['2026-12-26', '2027-01-26', '2027-01-26']);
    expect(span(anchoredCycle(d('2026-12-26'), 'QUARTERLY', 1))).toEqual(['2027-03-26', '2027-06-26', '2027-06-26']);
    expect(span(anchoredCycle(d('2026-12-26'), 'YEARLY', 0))).toEqual(['2026-12-26', '2027-12-26', '2027-12-26']);
  });

  it('finds the cycle a day falls in and the next one after a watermark', () => {
    const rule = { frequency: 'MONTHLY' as const, anchor: d('2026-12-26'), dueDay: 15 };
    expect(iso(cycleOn(rule, d('2027-02-25')).start)).toBe('2027-01-26');
    expect(iso(cycleOn(rule, d('2027-02-26')).start)).toBe('2027-02-26');
    expect(iso(nextCycle(rule, d('2027-01-26')).start)).toBe('2027-01-26');
    expect(iso(watermarkBefore(rule, cycleOn(rule, d('2027-05-01'))))).toBe('2027-04-26');
    expect(isWholeCycle(rule, { start: d('2026-12-26'), end: d('2027-01-26') })).toBe(true);
    expect(isWholeCycle(rule, { start: d('2026-12-01'), end: d('2026-12-31') })).toBe(false);
  });

  it('keeps calendar cycles for older schedules', () => {
    const rule = { frequency: 'MONTHLY' as const, anchor: null, dueDay: 15 };
    expect(span(nextCycle(rule, d('2026-12-31')))).toEqual(['2027-01-01', '2027-01-31', '2027-02-15']);
  });
});

describe('cycleChoiceOf', () => {
  const today = d('2026-12-28');

  it('proposes the approval day for a first obligation from the form, calendar for the API', () => {
    const c = cycleChoiceOf(schedule(), 'MONTHLY', undefined, 'APPROVAL', today);
    expect([c.first, c.mode, iso(c.anchor as Date)]).toEqual([true, 'APPROVAL', '2026-12-28']);
    expect(cycleChoiceOf(schedule(), 'MONTHLY', undefined, null, today).anchor).toBeNull();
  });

  it('uses a chosen day, refused before the business licence starts', () => {
    const licenses = [{ type: 'BUSINESS_LICENSE', issued_date: d('2026-12-01'), expiry_date: d('2027-06-30') }];
    const s = schedule({ project: { end_date: null, licenses } });
    expect(cycleChoiceOf(s, 'MONTHLY', { mode: 'CUSTOM', date: d('2026-12-10') }, null, today).beforeLicence).toBe(false);
    expect(cycleChoiceOf(s, 'MONTHLY', { mode: 'CUSTOM', date: d('2026-11-15') }, null, today).beforeLicence).toBe(true);
  });

  it('follows the started schedule afterwards', () => {
    const started = schedule({ calc_params: { cycle_anchor: 'APPROVAL' }, last_generated_to: d('2027-01-26') });
    const c = cycleChoiceOf(started, 'MONTHLY', { mode: 'CUSTOM', date: d('2026-12-01') }, 'APPROVAL', today);
    expect([c.first, iso(c.anchor as Date)]).toEqual([false, '2026-12-26']);
    expect(iso(choiceCycle(c, 'MONTHLY', 15, d('2027-03-01')).start)).toBe('2027-02-26');
  });
});

describe('stop date', () => {
  it('is the earlier of the latest business licence expiry and the project end', () => {
    const licenses = [
      { type: 'BUSINESS_LICENSE', issued_date: null, expiry_date: d('2027-06-30') },
      { type: 'ECC', issued_date: null, expiry_date: d('2027-01-01') },
    ];
    expect(iso(scheduleStopOf(schedule({ project: { end_date: d('2027-12-31'), licenses } })) as Date)).toBe('2027-06-30');
    expect(iso(scheduleStopOf(schedule({ project: { end_date: d('2027-03-01'), licenses } })) as Date)).toBe('2027-03-01');
    expect(scheduleStopOf(schedule())).toBeNull();
  });

  it('lets a cycle start only before the stop', () => {
    expect(startsBeforeStop(d('2027-06-26'), d('2027-06-30'))).toBe(true);
    expect(startsBeforeStop(d('2027-07-26'), d('2027-06-30'))).toBe(false);
    expect(startsBeforeStop(d('2030-01-01'), null)).toBe(true);
  });
});

describe('cycleChoiceOf — licence check', () => {
  it('does not hold the approval day to the licence start', () => {
    const licenses = [{ type: 'BUSINESS_LICENSE', issued_date: d('2026-12-29'), expiry_date: null }];
    const s = schedule({ project: { end_date: null, licenses } });
    expect(cycleChoiceOf(s, 'MONTHLY', { mode: 'APPROVAL' }, null, d('2026-12-28')).beforeLicence).toBe(false);
  });
});
