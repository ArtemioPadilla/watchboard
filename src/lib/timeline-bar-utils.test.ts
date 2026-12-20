import { describe, expect, it } from 'vitest';
import { formatDate } from './timeline-bar-utils';

describe('formatDate', () => {
  it('is US English by default', () => {
    expect(formatDate('2026-11-26')).toBe('Nov 26, 2026');
  });
  it('follows the page locale', () => {
    expect(formatDate('2026-11-26', 'es')).toMatch(/^26 nov\.? 2026$/);
    expect(formatDate('2026-11-26', 'fr')).toMatch(/^26 nov\.? 2026$/);
    expect(formatDate('2026-11-26', 'pt')).toMatch(/26/);
    expect(formatDate('2026-11-26', 'pt')).not.toMatch(/Nov 26/);
  });
});
