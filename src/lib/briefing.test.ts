import { describe, expect, it } from 'vitest';
import { briefingDescription } from './briefing';

describe('briefingDescription', () => {
  it('uses the singular for one event and one tracker', () => {
    expect(briefingDescription(1, 1, 'Sunday, March 3, 1918')).toBe('1 event across 1 tracker on Sunday, March 3, 1918. Cross-tracker intelligence summary.');
  });
  it('uses the plural otherwise', () => {
    expect(briefingDescription(5, 2, 'X')).toMatch(/^5 events across 2 trackers on X\./);
  });
});
