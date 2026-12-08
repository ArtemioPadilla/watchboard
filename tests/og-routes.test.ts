/**
 * The two OG endpoints, run for real (satori, the resvg worker, sharp on the
 * checked-in earth texture) against a small mocked tracker.
 *
 * - The tracker card must not touch the network (BX-01): it used to download
 *   event thumbnails and decode them with sharp, the probable cause of the
 *   exit-134 aborts in CI. `fetch` is replaced by a recorder that throws, and
 *   the mocked data carries thumbnails the old code would have fetched.
 * - The per-event endpoint must render exactly the events whose page
 *   advertises their own card (B-01), or an og:image points at a missing PNG.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { ogEventCutoff, eventOgImageUrl } from '../src/lib/og-event-policy';
import { eventToSlug } from '../src/lib/event-slug';
import { flattenTimelineEvents } from '../src/lib/timeline-utils';
import { TrackerConfigSchema } from '../src/lib/tracker-config';

// vi.mock factories are hoisted above the imports, so the config is built
// inside vi.hoisted from a real tracker.json run through the real schema.
const { CONFIG } = vi.hoisted(() => {
  const { readFileSync } = require('node:fs') as typeof import('node:fs');
  const raw = JSON.parse(readFileSync('trackers/iran-conflict/tracker.json', 'utf8'));
  return { CONFIG: { ...raw, slug: 'test-tracker', status: 'active' } };
});

const event = (year: string, id: string) => ({
  id,
  year,
  title: `Event ${id}`,
  detail: 'detail',
  type: 'military',
  sources: [{ name: 'Reuters', tier: 2 }],
  media: [{ type: 'image', url: `https://example.com/${id}`, thumbnail: `https://img.example.com/${id}.jpg` }],
});

const TIMELINE = [
  {
    era: 'Old',
    events: [event('1999-05-01', 'ancient'), event('2026-10-01', 'october')],
  },
  {
    era: 'Recent',
    events: [
      event('2026-11-07', 'at_cutoff'),
      event('2026-11-06', 'day_before_cutoff'),
      event('2026-12-01', 'recent'),
      event('2026-12-07', 'newest'),
    ],
  },
];

vi.mock('../src/lib/tracker-registry', () => ({
  loadAllTrackers: () => [CONFIG, { ...CONFIG, slug: 'draft-tracker', status: 'draft' }],
}));

vi.mock('../src/lib/data', () => ({
  loadTrackerData: () => ({
    kpis: [{ label: 'Strikes', value: '12', color: 'red' }],
    timeline: TIMELINE,
  }),
}));

describe('/og/[tracker].png', () => {
  const realFetch = globalThis.fetch;
  let calls: string[];

  beforeEach(() => {
    calls = [];
    globalThis.fetch = vi.fn(async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const url = input instanceof Request ? input.url : String(input);
      // satori instantiates its yoga layout engine from an inline data: URL
      // through fetch; that is not network access.
      if (url.startsWith('data:')) return realFetch(input, init);
      calls.push(url);
      throw new Error('network access is not allowed while rendering OG cards');
    }) as typeof fetch;
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  it('renders a PNG from local files only, without any network request', async () => {
    const config = TrackerConfigSchema.parse(CONFIG);
    const mod = await import('../src/pages/og/[tracker].png');
    const res = await (mod.GET as (ctx: unknown) => Promise<Response>)({ props: { config } });

    expect(calls).toEqual([]);
    expect(res.headers.get('Content-Type')).toBe('image/png');
    const bytes = new Uint8Array(await res.arrayBuffer());
    // PNG signature, and big enough to be the real card rather than empty
    expect(Array.from(bytes.slice(0, 8))).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    expect(bytes.length).toBeGreaterThan(10_000);
  }, 60_000);
});

describe('/og/[tracker]/[eventSlug].png', () => {
  it('renders only recent events, and exactly those whose page points at its own card', async () => {
    const mod = await import('../src/pages/og/[tracker]/[eventSlug].png');
    const paths = (await (mod.getStaticPaths as () => unknown)()) as {
      params: { tracker: string; eventSlug: string };
    }[];

    const rendered = paths.map((p) => `${p.params.tracker}/${p.params.eventSlug}`).sort();
    expect(rendered).toEqual([
      'test-tracker/2026-11-07-at-cutoff',
      'test-tracker/2026-12-01-recent',
      'test-tracker/2026-12-07-newest',
    ]);

    // What the event page advertises, computed the way [...slug].astro does.
    const all = flattenTimelineEvents(TIMELINE as never);
    const cutoff = ogEventCutoff(all);
    const prefix = 'https://watchboard.dev/og/test-tracker/';
    const advertised = all
      .map((ev) => eventOgImageUrl({ siteUrl: 'https://watchboard.dev', basePath: '/', trackerSlug: 'test-tracker', event: ev, cutoff }))
      .filter((url) => url.startsWith(prefix))
      .map((url) => `test-tracker/${url.slice(prefix.length, -'.png'.length)}`)
      .sort();
    expect(advertised).toEqual(rendered);

    // Every other event falls back to the tracker card.
    const older = all.filter((ev) => !rendered.includes(`test-tracker/${eventToSlug(ev.resolvedDate, ev.id)}`));
    expect(older.map((ev) => ev.id).sort()).toEqual(['ancient', 'day_before_cutoff', 'october']);
    for (const ev of older) {
      expect(
        eventOgImageUrl({ siteUrl: 'https://watchboard.dev', basePath: '/', trackerSlug: 'test-tracker', event: ev, cutoff }),
      ).toBe('https://watchboard.dev/og/test-tracker.png');
    }
  });
});
