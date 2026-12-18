import { describe, expect, it } from '@jest/globals';
import { complianceIds } from '@/modules/projects/project.rules';

const verdicts = new Map([
  ['1', { verdict: 'OK' }],
  ['2', { verdict: 'NON' }],
  ['3', { verdict: null }],
]);

describe('complianceIds', () => {
  it('keeps the projects with that verdict', () => {
    expect(complianceIds(verdicts, 'NON')).toEqual({ idIn: [2n] });
    expect(complianceIds(verdicts, 'PARTIAL')).toEqual({ idIn: [] });
  });

  it('WAIT leaves out every assessed project', () => {
    expect(complianceIds(verdicts, 'WAIT')).toEqual({ idNotIn: [1n, 2n] });
  });
});
