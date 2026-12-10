import { builtinSteps, DEFAULT_SLA_DAYS, dueAt, stepsFromStages } from '@/modules/approvals/approval.steps';

describe('stepsFromStages', () => {
  const now = new Date('2026-12-10T00:00:00Z');

  it('puts the submission first and one step per stage, only the first open step timed', () => {
    const steps = stepsFromStages(
      [
        { id: 11n, name: 'ກວດ', kind: 'REVIEW', sla_days: 2 },
        { id: 12n, name: 'ອະນຸມັດ', kind: 'APPROVE', sla_days: 3 },
        { id: 13n, name: 'ແຈ້ງການເງິນ', kind: 'ACKNOWLEDGE', sla_days: 1 },
      ],
      now,
    );
    expect(steps.map((s) => [s.step_no, s.role, s.stage_id ?? null])).toEqual([
      [1, 'PROPOSER', null],
      [2, 'REVIEWER', 11n],
      [3, 'APPROVER', 12n],
      [4, 'APPROVER', 13n],
    ]);
    expect(steps[1]?.due_at).toEqual(dueAt(now, 2));
    expect(steps[2]?.due_at).toBeUndefined();
    expect(steps[2]?.sla_days).toBe(3);
  });

  it('dueAt adds whole days', () => {
    expect(dueAt(now, 3).toISOString()).toBe('2026-12-13T00:00:00.000Z');
  });
});

describe('builtinSteps', () => {
  const now = new Date('2026-12-10T00:00:00Z');

  it('times the built-in chain with the rule days, else the default', () => {
    const steps = builtinSteps(
      [
        { step_no: 1, role: 'PROPOSER', department: 'TRACKING' },
        { step_no: 2, role: 'REVIEWER', department: 'INSPECTION', sla_days: 5 },
        { step_no: 3, role: 'APPROVER', department: 'INSPECTION' },
      ],
      now,
    );
    expect(steps.map((s) => s.sla_days)).toEqual([null, 5, DEFAULT_SLA_DAYS]);
    expect(steps[1]?.due_at).toEqual(dueAt(now, 5));
    expect(steps[2]?.due_at).toBeUndefined();
  });
});
