import {
  normalizeStage,
  publishProblems,
  type StageInput,
} from '@/modules/approval-workflows/workflow.rules';

const stage = (over: Partial<StageInput> = {}): StageInput => ({
  name: 'ກວດຍອດ',
  kind: 'REVIEW',
  role_id: null,
  sla_days: 2,
  allow_return: true,
  require_comment: false,
  assignee_ids: [1n],
  ...over,
});

describe('normalizeStage', () => {
  it('trims the name and never lets an acknowledgement be sent back', () => {
    expect(normalizeStage(stage({ name: '  ແຈ້ງ  ', kind: 'ACKNOWLEDGE' }))).toMatchObject({ name: 'ແຈ້ງ', allow_return: false });
    expect(normalizeStage(stage({ kind: 'APPROVE' })).allow_return).toBe(true);
  });
});

describe('publishProblems', () => {
  it('is empty for a complete workflow', () => {
    expect(publishProblems([stage(), stage({ assignee_ids: [2n, 3n] })])).toEqual([]);
  });

  it('flags a missing name, bad days and a stage without people, by position', () => {
    expect(publishProblems([stage({ name: ' ' }), stage({ sla_days: 0, assignee_ids: [] })])).toEqual([
      { position: 1, problem: 'no_name' },
      { position: 2, problem: 'bad_days' },
      { position: 2, problem: 'unassigned' },
    ]);
  });

  it('flags two stages whose only decider is the same person (one person cannot decide twice)', () => {
    expect(publishProblems([stage(), stage({ assignee_ids: [1n] })])).toEqual([{ position: 2, problem: 'same_person' }]);
    expect(publishProblems([stage(), stage({ assignee_ids: [1n, 2n] })])).toEqual([]);
  });
});
