/**
 * The dashboard payload's `eventPlaces` (src/lib/event-places.ts): recent
 * events no map point carries, placed where their title says they happened.
 * On 2026-12-21 the newest map point of 67 unfrozen live trackers was a week
 * or more older than their newest event, so the map's 7-day window showed
 * none of the week's news. Checked against the real corpus through the real
 * endpoints, in English and Spanish.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { GET as enGet } from '../../src/pages/api/data/[tracker].json';
import { GET as localeGet, getStaticPaths as localePaths } from '../../src/pages/api/data/[locale]/[tracker].json';
import { loadTrackerConfig } from '../../src/lib/tracker-registry';
import { EVENT_PLACES_DAYS, EVENT_PLACES_MAX } from '../../src/lib/event-places';
import type { TrackerDataPayload } from '../../src/lib/tracker-data-payload';

const SLUG = 'ukraine-war';
let en: TrackerDataPayload;

async function call(get: typeof enGet, props: Record<string, unknown>): Promise<TrackerDataPayload> {
  const res = await (get as (ctx: unknown) => Promise<Response> | Response)({ props, params: {} });
  return JSON.parse(await res.text());
}

beforeAll(async () => {
  en = await call(enGet, { config: loadTrackerConfig(SLUG) });
}, 120_000);

describe('event places in the dashboard payload', () => {
  it('places recent events of a live tracker, each one an event of the payload', () => {
    const places = en.eventPlaces ?? [];
    expect(places.length).toBeGreaterThan(0);
    expect(places.length).toBeLessThanOrEqual(EVENT_PLACES_MAX);
    const eventIds = new Set(en.timeline.flatMap((era) => era.events.map((e) => e.id)));
    const cutoff = new Date(Date.now() - (EVENT_PLACES_DAYS + 1) * 86_400_000).toISOString().slice(0, 10);
    for (const p of places) {
      expect(eventIds.has(p.id), p.id).toBe(true);
      expect(p.date >= cutoff, `${p.id} ${p.date}`).toBe(true);
      expect(p.place.length).toBeGreaterThan(0);
      expect([1, 2, 3, 4]).toContain(p.tier);
    }
    expect(new Set(places.map((p) => p.id)).size).toBe(places.length);
  });

  it('never places an event a map point or line already carries', () => {
    const carried = new Set([...en.mapPoints.map((p) => p.id), ...en.mapLines.map((l) => l.id)]);
    for (const p of en.eventPlaces ?? []) expect(carried.has(p.id), p.id).toBe(false);
  });

  it('a historical tracker gets none', async () => {
    const ww1 = await call(enGet, { config: loadTrackerConfig('world-war-1') });
    expect(ww1.eventPlaces).toBeUndefined();
  });

  it('a translated payload carries the English list, so every locale draws the same places', async () => {
    const paths = await (localePaths as unknown as () => Promise<{ props: { config: { slug: string }; locale: string } }[]>)();
    const es = paths.find((p) => p.props.locale === 'es' && p.props.config.slug === SLUG);
    if (!es) return; // no current Spanish translation of this tracker today: the page reads the English payload
    const payload = await call(localeGet, es.props);
    expect(payload.eventPlaces).toEqual(en.eventPlaces);
  });
});
