/**
 * The map's "Also in…" (audit F6): the pure helpers, and against the real
 * corpus that every entry the selection card links goes to an event page the
 * build creates (the event exists in that tracker's data on that day), never
 * to the tracker itself, and stays within ALSO_IN_MAX.
 */
import { describe, expect, it } from 'vitest';
import { alsoInHref, alsoInTitle, alsoInTrackerName, type MapAlsoInEntry } from './also-in';
import { ALSO_IN_MAX, alsoInForMap, mapItemIds } from './also-in-build';
import { loadTrackerData } from './data';
import { pageGraph } from './ontology/page-graph';
import { loadAllTrackers } from './tracker-registry';
import { flattenTimelineEvents } from './timeline-utils';

const entry = (over: Partial<MapAlsoInEntry> = {}): MapAlsoInEntry => ({
  tracker: 'ukraine', trackerName: 'Ukraine', event: 'kyiv-strike', date: '2026-08-22',
  title: 'Strike on Kyiv', hasPage: true, ...over,
});

describe('also-in helpers', () => {
  it('names the tracker in Spanish only on Spanish pages, and only when a name is recorded', () => {
    expect(alsoInTrackerName(entry({ trackerNameEs: 'Ucrania' }), 'es')).toBe('Ucrania');
    expect(alsoInTrackerName(entry({ trackerNameEs: 'Ucrania' }), 'fr')).toBe('Ukraine');
    expect(alsoInTrackerName(entry(), 'es')).toBe('Ukraine');
  });

  it('links the event page, and nothing when the event has none', () => {
    expect(alsoInHref(entry())).toBe('/ukraine/events/2026-08-22-kyiv-strike/');
    expect(alsoInHref(entry(), '/base')).toBe('/base/ukraine/events/2026-08-22-kyiv-strike/');
    expect(alsoInHref(entry({ hasPage: false }))).toBeUndefined();
  });

  it('in Spanish gives the Spanish title and page when they exist, else the English ones, marked', () => {
    const es = entry({ titleEs: 'Ataque a Kiev', esPage: true });
    expect(alsoInHref(es, '/', 'es')).toBe('/es/ukraine/events/2026-08-22-kyiv-strike/');
    expect(alsoInHref(es, '/', 'fr')).toBe('/ukraine/events/2026-08-22-kyiv-strike/');
    expect(alsoInHref(entry(), '/', 'es')).toBe('/ukraine/events/2026-08-22-kyiv-strike/');
    expect(alsoInTitle(es, 'es')).toEqual({ text: 'Ataque a Kiev' });
    expect(alsoInTitle(es, 'pt')).toEqual({ text: 'Strike on Kyiv', lang: 'en' });
    expect(alsoInTitle(entry(), 'en')).toEqual({ text: 'Strike on Kyiv' });
  });

  it('collects the ids the map can select', () => {
    expect(mapItemIds({ mapPoints: [{ id: 'p' }], mapLines: [{ id: 'l' }] }, [{ id: 'e' }])).toEqual(['p', 'l', 'e']);
  });
});

describe('alsoInForMap (real data)', () => {
  it('links only to event pages that exist, never to its own tracker', () => {
    const pg = pageGraph();
    const byTracker = new Map<string, string[]>();
    for (const key of pg.graph.happeningOfEvent.keys()) {
      const [slug, id] = key.split('/');
      byTracker.set(slug, [...(byTracker.get(slug) ?? []), id]);
    }
    const built = new Map(loadAllTrackers().filter((t) => t.status !== 'draft').map((t) => [t.slug, t]));
    const eventDays = new Map<string, Map<string, string>>();
    const daysOf = (slug: string) => {
      let days = eventDays.get(slug);
      if (!days) {
        const cfg = built.get(slug);
        days = new Map(cfg ? flattenTimelineEvents(loadTrackerData(slug, cfg.eraLabel).timeline).map((e) => [e.id, e.resolvedDate]) : []);
        eventDays.set(slug, days);
      }
      return days;
    };

    const problems: string[] = [];
    let linked = 0;
    for (const [slug, ids] of byTracker) {
      if (!built.has(slug)) continue;
      for (const [id, also] of Object.entries(alsoInForMap(slug, ids))) {
        if (also.entries.length > ALSO_IN_MAX) problems.push(`${slug}/${id}: ${also.entries.length} entries`);
        if (also.total < also.entries.length) problems.push(`${slug}/${id}: total ${also.total} < ${also.entries.length}`);
        for (const e of also.entries) {
          if (e.tracker === slug) problems.push(`${slug}/${id}: lists its own tracker`);
          if (!built.has(e.tracker)) problems.push(`${slug}/${id}: ${e.tracker} is not built`);
          if (!e.hasPage) continue;
          linked++;
          const day = daysOf(e.tracker).get(e.event);
          if (day !== e.date) problems.push(`${slug}/${id} → ${e.tracker}/${e.event} on ${e.date}: ${day ? `filed on ${day}` : 'no such event'}`);
        }
      }
    }
    expect(problems).toEqual([]);
    expect(linked).toBeGreaterThan(0);
  }, 120_000);
});
