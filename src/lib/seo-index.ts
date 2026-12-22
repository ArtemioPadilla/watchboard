/**
 * Build-time index of what the SEO rules in seo.ts need to know per tracker:
 * status, temporal, event count, latest event day, and whether it is thin;
 * plus the entity pages that exist (ontology ON-10) and their lastmod.
 *
 * Read straight from `trackers/` with node:fs rather than through
 * import.meta.glob, because astro.config.mjs (the sitemap `filter` and
 * `serialize` hooks) runs outside Vite's module graph. BaseLayout.astro reads
 * the same function, so the page's `noindex` and its absence from the sitemap
 * come from one computation.
 *
 * Fails loudly when `trackers/` is missing or yields nothing: an empty index
 * would make every tracker look healthy and every lastmod disappear, which is
 * exactly the green-build-that-did-nothing this repo keeps finding.
 */
import fs from 'node:fs';
import path from 'node:path';
import { getEntityPages } from './ontology/entity-pages-node';
import {
  latestDay,
  parseEventDay,
  thinTrackerReason,
  type EntitySeoEntry,
  type SeoIndex,
  type TrackerSeoEntry,
} from './seo';

function readJson(file: string): unknown {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return undefined;
  }
}

/** Collect one tracker's SEO inputs from its directory. */
export function readTrackerSeoEntry(trackerDir: string, now: Date): TrackerSeoEntry | undefined {
  const config = readJson(path.join(trackerDir, 'tracker.json')) as
    | { slug?: string; status?: string; temporal?: string }
    | undefined;
  if (!config || typeof config !== 'object') return undefined;
  const slug = config.slug || path.basename(trackerDir);
  const status = config.status || 'active';

  let eventCount = 0;
  const days: string[] = [];
  // Events per day-precise date: the briefing pages' event counts.
  const dayCounts = new Map<string, number>();
  const countDay = (day: string, n: number) => dayCounts.set(day, (dayCounts.get(day) ?? 0) + n);
  const preciseDays: string[] = [];

  const timeline = readJson(path.join(trackerDir, 'data', 'timeline.json'));
  if (Array.isArray(timeline)) {
    for (const era of timeline) {
      const events = (era as { events?: unknown })?.events;
      if (!Array.isArray(events)) continue;
      for (const ev of events) {
        eventCount++;
        const parsed = parseEventDay((ev as { year?: string })?.year);
        if (!parsed) continue;
        days.push(parsed.day);
        if (parsed.precise) {
          preciseDays.push(parsed.day);
          countDay(parsed.day, 1);
        }
      }
    }
  }

  const eventsDir = path.join(trackerDir, 'data', 'events');
  if (fs.existsSync(eventsDir)) {
    for (const file of fs.readdirSync(eventsDir)) {
      const m = file.match(/^(\d{4}-\d{2}-\d{2})\.json$/);
      if (!m) continue;
      const events = readJson(path.join(eventsDir, file));
      if (!Array.isArray(events) || events.length === 0) continue;
      eventCount += events.length;
      // The partition's file name is the day the pipeline filed it under; the
      // events' own `year` strings inside are often "Mar 1" with no year.
      days.push(m[1]);
      preciseDays.push(m[1]);
      countDay(m[1], events.length);
    }
  }

  const input = { slug, status, temporal: config.temporal || 'live', eventCount, latestEventDate: latestDay(days, now) };
  return { ...input, thin: thinTrackerReason(input, now), lastmod: latestDay(preciseDays, now), dayCounts };
}

/** Build the index for every tracker under `<rootDir>/trackers`. */
export function buildSeoIndex(rootDir: string, now: Date): SeoIndex {
  const trackersDir = path.join(rootDir, 'trackers');
  if (!fs.existsSync(trackersDir)) {
    throw new Error(`[seo-index] no trackers/ directory under ${rootDir}`);
  }
  const trackers = new Map<string, TrackerSeoEntry>();
  const briefingEvents = new Map<string, number>();
  for (const name of fs.readdirSync(trackersDir).sort()) {
    const dir = path.join(trackersDir, name);
    if (!fs.statSync(dir).isDirectory()) continue;
    const entry = readTrackerSeoEntry(dir, now);
    // Draft trackers have no pages, so they have nothing to index or exclude.
    if (entry && entry.status !== 'draft') {
      trackers.set(entry.slug, entry);
      // /briefing/{day}/ lists every non-draft tracker's events of that day.
      for (const [day, n] of entry.dayCounts ?? []) briefingEvents.set(day, (briefingEvents.get(day) ?? 0) + n);
    }
  }
  if (trackers.size === 0) {
    throw new Error(`[seo-index] found no trackers under ${trackersDir}`);
  }
  // Entity pages (ontology ON-10): the same memoised computation the
  // /entity/ routes generate their pages from, so the sitemap lists exactly
  // the pages that were built.
  const entityPages = new Map<string, EntitySeoEntry>();
  for (const page of getEntityPages(rootDir, now).values()) entityPages.set(page.id, { lastmod: page.lastmod });
  const editions = path.join(rootDir, 'public/_edition');
  const latestEdition = fs.existsSync(editions)
    ? fs.readdirSync(editions).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort().at(-1)?.slice(0, 10)
    : undefined;
  return { trackers, localizedSlugs: new Set(trackers.keys()), entityPages, briefingEvents, ...(latestEdition ? { latestEdition } : {}) };
}

let cached: { key: string; index: SeoIndex } | undefined;

/**
 * Memoised index for the build, keyed by root and UTC day. The layout (inside
 * the Vite bundle) and astro.config.mjs each hold their own copy; they agree
 * unless the build straddles midnight UTC and a tracker sits exactly on the
 * 90-day edge, in which case the page and the sitemap differ for one build.
 */
export function getSeoIndex(rootDir: string = process.cwd(), now: Date = new Date()): SeoIndex {
  const key = `${rootDir}|${now.toISOString().slice(0, 10)}`;
  if (cached?.key !== key) cached = { key, index: buildSeoIndex(rootDir, now) };
  return cached.index;
}
