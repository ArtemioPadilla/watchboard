import { describe, it, expect } from 'vitest';
import { serializeProps } from 'astro/runtime/server/serialize.js';
import { escapeHTML } from 'astro/runtime/server/escape.js';
import { loadAllTrackers } from './tracker-registry';
import { homepagePayload, homepageTracker, HOMEPAGE_IMAGE_WIDTH } from './homepage-trackers';
import { loadTrackerData } from './data';
import { resolveEventDate } from './timeline-utils';
import { thumbnailProblem, sizedThumbnail, largeEnough, LARGE_CARD_MIN_WIDTH } from './media-utils';

// One payload per locale for the whole file: building it reads every tracker.
const trackers = loadAllTrackers();
const en = homepagePayload(trackers, 'en');
const es = homepagePayload(trackers, 'es');

describe('homepagePayload', () => {
  it('keeps only value and label on the KPIs', () => {
    const withKpis = en.trackers.filter((t) => t.topKpis.length > 0);
    expect(withKpis.length).toBeGreaterThan(50);
    for (const t of withKpis) for (const k of t.topKpis) expect(Object.keys(k).sort()).toEqual(['label', 'value']);
  });

  it('sends headlineEs only to the Spanish homepage, and no sections', () => {
    expect(en.trackers.every((t) => t.headlineEs === undefined)).toBe(true);
    expect(es.trackers.some((t) => !!t.headlineEs)).toBe(true);
    expect(en.trackers.every((t) => !('sections' in t))).toBe(true);
  });

  it('never ships a page URL as the hero image, on any locale (the locale pages skipped usableMedia)', () => {
    for (const t of [...en.trackers, ...es.trackers]) {
      if (t.latestEventMedia) expect(thumbnailProblem(t.latestEventMedia.url), t.slug).toBeUndefined();
    }
  });

  it('puts on the large cards only a picture known to be wide enough (measured, or from a resizing CDN)', () => {
    let checked = 0;
    for (const t of trackers.filter((x) => x.status !== 'draft')) {
      const url = en.trackers.find((c) => c.slug === t.slug)?.latestEventMedia?.url;
      if (!url) continue;
      const items = loadTrackerData(t.slug, t.eraLabel).timeline.flatMap((era) => era.events).flatMap((e) => e.media ?? []);
      // The same picture can illustrate two events, measured on one and not on
      // the other (chile, 2026-09-30 and 10-03): the homepage chose the item
      // that qualifies, so one of them must.
      const same = items.filter((m) => m.thumbnail && sizedThumbnail(m.thumbnail, HOMEPAGE_IMAGE_WIDTH) === url);
      expect(same.length, t.slug).toBeGreaterThan(0);
      const item = same.find((m) => m.suspect !== true && largeEnough(m, LARGE_CARD_MIN_WIDTH));
      expect(item, `${t.slug} ${url}`).toBeDefined();
      checked++;
    }
    expect(checked).toBeGreaterThan(50);
  });

  it('asks the image CDN for the homepage width', () => {
    for (const t of en.trackers) {
      const url = t.latestEventMedia?.url;
      if (url) expect(sizedThumbnail(url, HOMEPAGE_IMAGE_WIDTH), t.slug).toBe(url);
    }
  });

  it('serializes to under 450 KB of island props (654 KB in Dec 2026)', () => {
    const bytes = escapeHTML(serializeProps(en, { name: 'CommandCenter' } as never)).length;
    expect(bytes).toBeLessThan(450_000);
  });

  it('counts and ticker come from non-draft trackers', () => {
    expect(en.trackerCount).toBe(trackers.filter((t) => t.status !== 'draft').length);
    expect(en.trackers.length).toBe(en.trackerCount);
    expect(en.breakingTrackers.length).toBeLessThanOrEqual(12);
  });

  it('counts recent events from their `year` (the .astro copies read a missing `date` and counted none)', () => {
    const t = trackers.find((x) => x.slug === 'iran-conflict')!;
    const dates = loadTrackerData(t.slug, t.eraLabel).timeline.flatMap((e) => e.events).map((e) => resolveEventDate(e.year)).filter(Boolean) as string[];
    const newest = Math.max(...dates.map((d) => new Date(d).getTime()));
    const card = homepageTracker(t, 'en', newest + 12 * 3600_000);
    expect(card.recentEventCount).toBeGreaterThan(0);
    expect(card.avgSourceTier).toBeLessThan(4);
  });
});
