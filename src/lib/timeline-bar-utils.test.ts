import { describe, expect, it } from 'vitest';
import { formatPlaceDate, formatDate } from './timeline-bar-utils';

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

describe('formatPlaceDate', () => {
  it('shows a year for a place filed under one, and nothing before our era', () => {
    expect(formatPlaceDate('1773-01-01')).toBe('1773');
    expect(formatPlaceDate('0427-01-01', 'es')).toBe('427');
    expect(formatPlaceDate('0001-01-01')).toBe('');
    expect(formatPlaceDate('1928-12-06')).toBe('Dec 6, 1928');
  });
});
