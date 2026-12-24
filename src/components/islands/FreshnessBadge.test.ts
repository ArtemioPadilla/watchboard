import { describe, it, expect } from 'vitest';
import { classifyFreshness, closedText, formatAgo, freshnessText, staticUpdatedText } from './FreshnessBadge';
import { overdueHours } from '../../lib/ago';

const HOUR = 3_600_000;
const MIN  = 60_000;
const DAY  = 86_400_000;

describe('classifyFreshness', () => {
  const fresh = 12 * HOUR;
  const stale = 30 * HOUR;

  it('returns "fresh" for the inclusive lower bound (< 12h)', () => {
    expect(classifyFreshness(0, fresh, stale)).toBe('fresh');
    expect(classifyFreshness(11 * HOUR, fresh, stale)).toBe('fresh');
  });

  it('flips to "neutral" exactly at the fresh boundary (12h)', () => {
    // Spec: < 12h is fresh, exactly 12h falls into the neutral bucket.
    expect(classifyFreshness(fresh, fresh, stale)).toBe('neutral');
  });

  it('returns "neutral" between fresh and stale', () => {
    expect(classifyFreshness(20 * HOUR, fresh, stale)).toBe('neutral');
    expect(classifyFreshness(29 * HOUR + 59 * MIN, fresh, stale)).toBe('neutral');
  });

  it('returns "stale" at the inclusive upper bound (>= 30h)', () => {
    expect(classifyFreshness(stale, fresh, stale)).toBe('stale');
    expect(classifyFreshness(48 * HOUR, fresh, stale)).toBe('stale');
  });

  it('returns "unknown" for negative or non-finite diffs', () => {
    expect(classifyFreshness(-1, fresh, stale)).toBe('unknown');
    expect(classifyFreshness(NaN, fresh, stale)).toBe('unknown');
  });
});

// Review 2026-12, T-05/T8: /es/ showed "Updated 238 days ago — Data may be
// outdated" in English, because the strings were hard-coded.
describe('formatAgo / freshnessText / staticUpdatedText by locale', () => {
  const now = new Date(2026, 11, 24, 18).getTime();

  it('speaks the page locale', () => {
    expect(formatAgo(now - 30_000, now)).toBe('Updated 1 min ago');
    expect(formatAgo(now - 5 * MIN, now, 'es')).toBe('Actualizado hace 5 min');
    expect(formatAgo(now - 5 * HOUR, now, 'fr')).toBe('Mis à jour il y a 5 h');
    expect(formatAgo(now - 30 * HOUR, now, 'pt')).toBe('Atualizado ontem');
    expect(formatAgo(now - 47 * HOUR, now, 'es')).toBe('Actualizado hace 2 días');
  });

  it('translates the outdated warning', () => {
    expect(freshnessText(now - 9 * DAY, now, 'stale', 'es')).toBe('Actualizado hace 9 días — Los datos pueden estar desactualizados');
    expect(freshnessText(now - HOUR, now, 'fresh', 'es')).toBe('Actualizado hace 1 h');
  });

  // Plan 4.4: "Actualizado ayer — Los datos pueden estar desactualizados" on a topic reviewed every 7 days.
  it('never warns of what was updated yesterday', () => {
    expect(classifyFreshness(47 * HOUR, 12 * HOUR, overdueHours() * HOUR)).toBe('neutral');
  });

  it('renders the static SSR date in the locale', () => {
    expect(staticUpdatedText('2026-12-07T12:00:00Z')).toBe('Updated Dec 7');
    expect(staticUpdatedText('2026-12-07T12:00:00Z', 'es')).toMatch(/^Actualizado el 7 dic/);
    expect(staticUpdatedText('not a date', 'es')).toBe('');
  });

  // Plan 0.3: 28 of 45 historical trackers warned that their data "may be outdated".
  it('a closed topic says when it was reviewed, with the year, and warns of nothing', () => {
    expect(closedText('2026-10-15T18:00:00Z')).toBe('Reviewed Oct 15, 2026');
    expect(closedText('2026-10-15T18:00:00Z', 'es')).toBe('Revisado el 15 oct 2026');
  });
});
