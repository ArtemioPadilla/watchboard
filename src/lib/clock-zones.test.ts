import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { clockProblem, clockTime, clockUnchecked, PLACE_ZONES } from './clock-zones';
import { TrackerConfigSchema } from './tracker-config';

const winter = Date.parse('2026-12-24T13:37:00Z');
const summer = Date.parse('2026-07-24T13:37:00Z');

describe('clockTime', () => {
  it('keeps summer and winter time', () => {
    expect(clockTime(winter, 'Europe/Kyiv')).toBe('15:37');
    expect(clockTime(summer, 'Europe/Kyiv')).toBe('16:37');
    expect(clockTime(winter, 'Europe/Moscow')).toBe('16:37');
    expect(clockTime(winter, 'America/New_York')).toBe('08:37');
    expect(clockTime(summer, 'America/New_York')).toBe('09:37');
    expect(clockTime(winter, 'Asia/Kathmandu')).toBe('19:22');
    expect(clockTime(Date.parse('2026-12-24T00:05:00Z'), 'UTC')).toBe('00:05');
  });
  it('has no hour for a zone the browser does not know', () => {
    expect(clockTime(winter, 'Europe/Atlantis')).toBeNull();
  });
});

describe('clockProblem', () => {
  it('refuses a place with another place\'s zone, and an unknown zone', () => {
    expect(clockProblem({ label: 'Kyiv', timeZone: 'Europe/Kyiv' })).toBeNull();
    expect(clockProblem({ label: 'Kyiv', timeZone: 'Europe/Moscow' })).toMatch(/Kyiv keeps Europe\/Kyiv/);
    expect(clockProblem({ label: 'BOGOTA', timeZone: 'America/Lima' })).toMatch(/America\/Bogota/);
    expect(clockUnchecked({ label: 'Oslo', timeZone: 'Europe/Oslo' })).toBe(false);
    expect(clockUnchecked({ label: 'Oslo', timeZone: 'Europe/Kyiv' })).toBe(true);
    expect(clockProblem({ label: 'Atlantis', timeZone: 'Europe/Atlantis' })).toMatch(/not a time zone/);
  });
  it('knows a real zone for every place', () => {
    for (const zone of Object.values(PLACE_ZONES)) expect(clockTime(winter, zone), zone).toMatch(/^\d\d:\d\d$/);
  });
});

describe('the clocks of every tracker', () => {
  const clocks = readdirSync('trackers').filter(d => existsSync(`trackers/${d}/tracker.json`)).flatMap((slug) => {
    const raw = JSON.parse(readFileSync(`trackers/${slug}/tracker.json`, 'utf8'));
    return (raw.globe?.clocks ?? []).map((c: { label: string; timeZone: string }) => ({ slug, ...c }));
  });
  it('are in the zone of their city', () => {
    expect(clocks.length).toBeGreaterThan(200);
    expect(clocks.map(c => ({ slug: c.slug, problem: clockProblem(c) })).filter(c => c.problem)).toEqual([]);
    // A tracker a bot adds may name a new city: listed for a person, not a failure.
    const unchecked = clocks.filter(clockUnchecked);
    if (unchecked.length) console.warn('clocks to add to PLACE_ZONES:', unchecked);
  });
  it('are refused by the schema when they are not', () => {
    const raw = JSON.parse(readFileSync('trackers/ukraine-war/tracker.json', 'utf8'));
    expect(TrackerConfigSchema.safeParse(raw).success).toBe(true);
    raw.globe.clocks[0] = { label: 'Kyiv', offsetHours: 3 };
    expect(TrackerConfigSchema.safeParse(raw).success).toBe(false);
  });
});
