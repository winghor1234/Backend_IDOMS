import { describe, expect, it } from '@jest/globals';
import { bucketOf, byUrgency, canDecide, complaintStep, type DecidableView, progressOf } from '@/modules/dashboard/dashboard.rules';

const d = (s: string) => new Date(`${s}T00:00:00.000Z`);
const today = d('2026-12-18');

describe('dashboard rules', () => {
  it('groups a deadline into over / today / week / later', () => {
    expect(bucketOf(d('2026-12-17'), today)).toBe('over');
    expect(bucketOf(new Date('2026-12-18T15:30:00Z'), today)).toBe('today');
    expect(bucketOf(d('2026-12-25'), today)).toBe('week');
    expect(bucketOf(d('2026-12-26'), today)).toBe('later');
  });

  it('measures the days used, allowed and late', () => {
    expect(progressOf(d('2026-12-15'), d('2026-12-25'), today)).toEqual({ used: 3, total: 10, late_days: 0 });
    expect(progressOf(d('2026-12-01'), d('2026-12-08'), today)).toEqual({ used: 17, total: 7, late_days: 10 });
    expect(progressOf(d('2026-12-18'), d('2026-12-18'), today).total).toBe(1);
  });

  it('finds the complaint step waiting for this user', () => {
    const me = 7n;
    const desk = ['complaints.manage'];
    const officer = ['complaints.work', 'complaints.assign'];
    expect(complaintStep({ status: 'NEW', officer_id: null }, me, desk)).toBe('receive');
    expect(complaintStep({ status: 'NEW', officer_id: null }, me, officer)).toBeNull();
    expect(complaintStep({ status: 'REVIEWING', officer_id: null }, me, officer)).toBe('assign');
    expect(complaintStep({ status: 'ASSIGNED', officer_id: me }, me, officer)).toBe('start');
    expect(complaintStep({ status: 'INVESTIGATING', officer_id: 8n }, me, officer)).toBeNull();
    expect(complaintStep({ status: 'RESOLVED', officer_id: me }, me, desk)).toBe('close');
    expect(complaintStep({ status: 'CLOSED', officer_id: me }, me, desk)).toBeNull();
  });

  it('applies the approval segregation rules', () => {
    const base: DecidableView = {
      type: 'OBLIGATION_ISSUE',
      current_step: 2,
      submitted_by: 1n,
      steps: [
        { step_no: 1, role: 'PROPOSER', decision: 'APPROVED', actor_id: 1n, assignee_ids: [] },
        { step_no: 2, role: 'REVIEWER', decision: null, actor_id: null, assignee_ids: [] },
      ],
    };
    expect(canDecide(base, 5n, ['obligations.review'])).toBe(true);
    expect(canDecide(base, 5n, ['obligations.approve'])).toBe(false);
    expect(canDecide(base, 1n, ['obligations.review'])).toBe(false);
    const assigned = { ...base, steps: [base.steps[0]!, { ...base.steps[1]!, assignee_ids: [9n] }] };
    expect(canDecide(assigned, 9n, [])).toBe(true);
    expect(canDecide(assigned, 5n, ['obligations.review'])).toBe(false);
  });

  it('sorts by deadline, then kind', () => {
    const rows = [
      { due: '2026-12-20', kind: 'AUDIT' as const },
      { due: '2026-12-10', kind: 'COMPLAINT' as const },
      { due: '2026-12-10', kind: 'APPROVAL' as const },
    ];
    expect(rows.sort(byUrgency).map((r) => r.kind)).toEqual(['APPROVAL', 'COMPLAINT', 'AUDIT']);
  });
});
