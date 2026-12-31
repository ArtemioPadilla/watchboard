import { describe, it, expect } from 'vitest';
import { buildTrackerDataPayload, withEvents } from './tracker-data-payload';
import type { TrackerData } from './data';

const ev = (id: string) => ({ id, year: 'Dec 1, 2026', title: id, type: 'military', active: false, detail: '', sources: [] });
const data = (eventIds: string[]): TrackerData => ({
  kpis: [], mapPoints: [], mapLines: [], strikeTargets: [], retaliationData: [], assetsData: [], casualties: [], econ: [],
  claims: [], political: [], digests: [], missionTrajectory: null,
  meta: { dateline: '', heroHeadline: 'h', heroSubtitle: '', lastUpdated: '2026-12-01T00:00:00Z' },
  timeline: [{ era: 'Events', events: [ev('a'), ev('b')] }],
  englishFallback: { meta: true, kpis: false, eventIds, eras: ['Events'] },
} as unknown as TrackerData);

describe('buildTrackerDataPayload spanishPages', () => {
  it('marks the events with a page in Spanish, and touches nothing else', () => {
    const plain = withEvents(buildTrackerDataPayload(data([])));
    const es = withEvents(buildTrackerDataPayload(data([]), { spanishPages: new Set(['b']) }));
    expect(es.events.filter((e) => e.esPage).map((e) => e.id)).toEqual(['b']);
    expect(es.events.map(({ esPage: _, ...e }) => e)).toEqual(plain.events);
  });
});

describe('buildTrackerDataPayload weight', () => {
  it('carries each event once, and none of the tables the page has in its HTML', () => {
    const p = buildTrackerDataPayload(data([]));
    expect(JSON.stringify(p).match(/"id":"a"/g)).toHaveLength(1);
    expect(Object.keys(p).sort()).toEqual(['disclaimer', 'kpis', 'mapLines', 'mapPoints', 'meta', 'timeline']);
    expect(withEvents(p).events.map((e) => [e.id, e.resolvedDate])).toEqual([['a', '2026-12-01'], ['b', '2026-12-01']]);
  });
});

describe('buildTrackerDataPayload englishFallback', () => {
  it('is left out unless asked (the English payload and the equality tests)', () => {
    expect(buildTrackerDataPayload(data(['a'])).englishFallback).toBeUndefined();
  });

  it('lists the English events when some are translated', () => {
    expect(buildTrackerDataPayload(data(['a']), { englishFallback: true }).englishFallback)
      .toEqual({ allEvents: false, eventIds: ['a'], eras: ['Events'] });
  });

  it('says allEvents instead of listing every id', () => {
    expect(buildTrackerDataPayload(data(['a', 'b']), { englishFallback: true }).englishFallback)
      .toEqual({ allEvents: true, eventIds: [], eras: ['Events'] });
  });
});
