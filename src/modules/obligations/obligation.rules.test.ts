import { defaultPeriod, isEditable, isOverdue, periodKeyOf, stageOf } from '@/modules/obligations/obligation.rules';

describe('obligation rules', () => {
  it('maps every status to the prototype pipeline stage', () => {
    expect(stageOf('DRAFT')).toBe(0);
    expect(stageOf('RETURNED')).toBe(0);
    expect(stageOf('REVIEW')).toBe(1);
    expect(stageOf('NOTIFIED')).toBe(2);
    expect(stageOf('COLLECTING')).toBe(3);
    expect(stageOf('ESCALATED')).toBe(3);
    expect(stageOf('VERIFYING')).toBe(4);
    expect(stageOf('CLOSED')).toBe(5);
    expect(stageOf('CANCELLED')).toBeNull();
  });

  it('is editable only before the notice goes out', () => {
    expect(isEditable('DRAFT')).toBe(true);
    expect(isEditable('RETURNED')).toBe(true);
    expect(isEditable('REVIEW')).toBe(false);
    expect(isEditable('NOTIFIED')).toBe(false);
  });

  it('is overdue only while money is still owed', () => {
    const today = new Date('2026-11-30T10:00:00Z');
    const past = new Date('2026-11-29T00:00:00Z');
    expect(isOverdue('NOTIFIED', past, today)).toBe(true);
    expect(isOverdue('DRAFT', past, today)).toBe(false);
    expect(isOverdue('CLOSED', past, today)).toBe(false);
    expect(isOverdue('NOTIFIED', new Date('2026-11-30T00:00:00Z'), today)).toBe(false);
  });

  it('defaults to this month, due on the type day of next month (clamped)', () => {
    const p = defaultPeriod(new Date('2026-01-20T00:00:00Z'), 31);
    expect(p.start.toISOString().slice(0, 10)).toBe('2026-01-01');
    expect(p.end.toISOString().slice(0, 10)).toBe('2026-01-31');
    expect(p.due.toISOString().slice(0, 10)).toBe('2026-02-28');
    expect(periodKeyOf(new Date('2026-11-30T00:00:00Z'))).toBe('2611');
  });
});
