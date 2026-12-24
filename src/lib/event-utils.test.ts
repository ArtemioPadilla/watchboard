import { describe, it, expect } from 'vitest';
import { relativeTime } from './event-utils';

// Review 2026-12, T-05/T8: the homepage cards said "4h ago" / "22h ago" on /es/.
describe('relativeTime', () => {
  const now = Date.parse('2026-12-08T12:00:00Z');

  it('keeps the English output by default', () => {
    expect(relativeTime('2026-12-08T11:30:00Z', 'en', now)).toBe('30 min ago');
    expect(relativeTime('2026-12-08T08:00:00Z', 'en', now)).toBe('4h ago');
    expect(relativeTime('2026-12-06T12:00:00Z', 'en', now)).toBe('2 days ago');
  });

  it('speaks the page locale', () => {
    expect(relativeTime('2026-12-08T08:00:00Z', 'es', now)).toBe('hace 4 h');
    expect(relativeTime('2026-12-06T12:00:00Z', 'fr', now)).toBe('il y a 2 jours');
    expect(relativeTime('2026-12-08T11:30:00Z', 'pt', now)).toBe('há 30 min');
  });
});
