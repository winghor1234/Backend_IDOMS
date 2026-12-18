import { describe, expect, it } from '@jest/globals';
import {
  DEFAULT_THRESHOLDS,
  appliesTo,
  categoryRates,
  findingCode,
  nextCriterionCode,
  scoreOf,
  submitProblem,
  thresholdProblem,
  verdictOf,
} from '@/modules/audits/audit.rules';

const item = (weight: number, result: 'PASS' | 'PARTIAL' | 'FAIL' | null, is_mandatory = false, note: string | null = null) => ({
  weight,
  result,
  is_mandatory,
  note,
});

describe('audit rules', () => {
  it('scores marked items scaled to 100 and maps the verdict', () => {
    expect(scoreOf([item(20, 'PASS'), item(20, 'PARTIAL'), item(10, 'FAIL')], DEFAULT_THRESHOLDS)).toEqual({ score: 60, verdict: 'PARTIAL' });
    expect(scoreOf([item(15, 'PASS'), item(15, 'PASS')], DEFAULT_THRESHOLDS)).toEqual({ score: 100, verdict: 'OK' });
    expect(verdictOf(59, DEFAULT_THRESHOLDS)).toBe('NON');
    expect(scoreOf([], DEFAULT_THRESHOLDS).score).toBe(0);
  });

  it('caps the verdict at PARTIAL when a mandatory item fails', () => {
    const r = scoreOf([item(90, 'PASS'), item(10, 'FAIL', true)], DEFAULT_THRESHOLDS);
    expect(r).toEqual({ score: 90, verdict: 'PARTIAL' });
  });

  it('needs every item marked and a note on partial / failed ones', () => {
    expect(submitProblem([])).toMatch(/no criteria/);
    expect(submitProblem([{ ...item(10, null), code: 'C-01' }])).toMatch(/1 criteria/);
    expect(submitProblem([{ ...item(10, 'FAIL'), code: 'C-02' }])).toMatch(/C-02/);
    expect(submitProblem([{ ...item(10, 'FAIL', false, 'leak'), code: 'C-02' }, { ...item(5, 'PASS'), code: 'C-03' }])).toBeNull();
  });

  it('applies a criterion to every sector when none is listed', () => {
    expect(appliesTo([], 'MINING')).toBe(true);
    expect(appliesTo(['ENERGY'], 'MINING')).toBe(false);
  });

  it('numbers criteria and findings', () => {
    expect(nextCriterionCode(['C-01', 'C-09'])).toBe('C-10');
    expect(nextCriterionCode([])).toBe('C-01');
    expect(findingCode('AUD-2026-0018', 'C-05')).toBe('F-2026-0018-05');
  });

  it('checks the thresholds and rates categories', () => {
    expect(thresholdProblem({ ok_min: 60, partial_min: 60 })).not.toBeNull();
    expect(thresholdProblem({ ok_min: 80, partial_min: 60 })).toBeNull();
    const rates = categoryRates([
      { category: 'LICENSE', weight: 10, result: 'PASS' },
      { category: 'LICENSE', weight: 10, result: 'PARTIAL' },
      { category: 'PAYMENT', weight: 10, result: null },
    ]);
    expect(rates.find((r) => r.category === 'LICENSE')?.pct).toBe(75);
    expect(rates.find((r) => r.category === 'PAYMENT')?.pct).toBeNull();
  });
});
