import { describe, expect, it } from 'vitest';
import { pastPlans } from './past-plans';

describe('a plan whose day has passed (audit h4b 33)', () => {
  const note = 'Exports rose. A further round of formal talks is set for Sep 28–29.';
  it('is found once its day is two weeks behind', () => {
    expect(pastPlans(note, '2026-09-22', '2026-12-24')).toEqual(['A further round of formal talks is set for Sep 28–29.']);
    expect(pastPlans(note, '2026-09-22', '2026-10-05')).toEqual([]);
    expect(pastPlans('The trial is expected to begin on March 3, 2026.', '2025-12-01', '2026-12-24')).toHaveLength(1);
  });
  it('next January is not last January, and a plan told in the past is history', () => {
    expect(pastPlans('The ruling is due in January.', '2026-12-10', '2026-12-24')).toEqual([]);
    expect(pastPlans('The round had been scheduled for Sep 8 and was put off.', '2026-09-20', '2026-12-24')).toEqual([]);
  });
});
