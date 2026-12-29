/**
 * ontology/entity-pages-node.ts — load the entity pages (entity-pages.ts) from
 * a repository root with node:fs, once per process.
 *
 * node:fs rather than import.meta.glob because astro.config.mjs (the sitemap
 * hooks, through seo-index.ts) runs outside Vite's module graph, and the
 * sitemap and the routes must agree on which pages exist. The routes, the
 * index page, BaseLayout's SEO index and the sitemap all call
 * `getEntityPages()`; the graph and the event index are built on the first
 * call and memoised by root and UTC day, so ~900 pages cost one read of the
 * corpus, not one per page.
 *
 * Event dates are resolved exactly as src/lib/data.ts + flattenTimelineEvents
 * do for the event permalink pages (timeline.json eras first, then the daily
 * partitions, a year-less `year` completed from the partition's file name),
 * so every link this builds points at a page that exists.
 * tests/entity-pages.test.ts compares the two on real trackers.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { resolveEventDate } from '../timeline-utils';
import { buildEntityPages, type EntityPage, type EventRecord } from './entity-pages';
import { loadGraph } from './graph-node';

const MONTH_NAMES: Record<string, string> = {
  '01': 'Jan', '02': 'Feb', '03': 'Mar', '04': 'Apr', '05': 'May', '06': 'Jun',
  '07': 'Jul', '08': 'Aug', '09': 'Sep', '10': 'Oct', '11': 'Nov', '12': 'Dec',
};
const PARTITION = /^(\d{4})-(\d{2})-(\d{2})\.json$/;
const MONTH_DAY = /^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+\d{1,2}$/i;

function readJson(file: string): unknown {
  if (!existsSync(file)) return undefined;
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return undefined;
  }
}

type RawEvent = { id?: unknown; year?: unknown; title?: unknown };

/** The `year` string data.ts serves for an event of a daily partition. */
export function partitionYear(year: string, file: string): string {
  const m = file.match(PARTITION);
  if (!m) return year;
  const mon = MONTH_NAMES[m[2]];
  if (!mon) return year;
  if (/^\d{4}$/.test(year)) return `${mon} ${Number(m[3])}, ${m[1]}`;
  if (MONTH_DAY.test(year)) return `${year}, ${m[1]}`;
  return year;
}

/**
 * id → date and title of one tracker's own events (timeline.json eras, then
 * the daily partitions in date order). The first occurrence of an id wins.
 */
export function readTrackerEvents(trackerDir: string): Map<string, EventRecord> {
  const out = new Map<string, EventRecord>();
  const add = (ev: RawEvent, year: string) => {
    if (typeof ev?.id !== 'string' || out.has(ev.id)) return;
    out.set(ev.id, { date: resolveEventDate(year), title: typeof ev.title === 'string' ? ev.title : '' });
  };

  const timeline = readJson(join(trackerDir, 'data', 'timeline.json'));
  if (Array.isArray(timeline)) {
    for (const era of timeline) {
      const events = (era as { events?: unknown })?.events;
      if (!Array.isArray(events)) continue;
      for (const ev of events as RawEvent[]) add(ev, String(ev?.year ?? ''));
    }
  }

  const dir = join(trackerDir, 'data', 'events');
  const files = existsSync(dir) ? readdirSync(dir).filter((f) => PARTITION.test(f)).sort() : [];
  for (const file of files) {
    const events = readJson(join(dir, file));
    if (!Array.isArray(events)) continue;
    for (const ev of events as RawEvent[]) add(ev, partitionYear(String(ev?.year ?? ''), file));
  }
  return out;
}

/** Build the entity pages of a repository root, with no memo. */
export function loadEntityPages(root: string, now: Date): Map<string, EntityPage> {
  const { input, graph } = loadGraph(root);
  const events = new Map<string, EventRecord>();
  // Only trackers that have entity-tagged events and are shown (no drafts).
  for (const slug of Object.keys(input.eventEntities).sort()) {
    if (!graph.trackers.has(slug)) continue;
    for (const [id, rec] of readTrackerEvents(join(root, 'trackers', slug))) events.set(`${slug}/${id}`, rec);
  }
  return buildEntityPages(input, graph, events, now);
}

let cached: { key: string; pages: Map<string, EntityPage> } | undefined;

/** The ones that are built: a name we follow has its topic's page, and its old address goes there (astro.config.mjs). */
export function builtEntityPages(root: string = process.cwd(), now: Date = new Date()): EntityPage[] {
  return [...getEntityPages(root, now).values()].filter((p) => !p.topic);
}

/** Memoised entity pages for the build, keyed by root and UTC day. */
export function getEntityPages(root: string = process.cwd(), now: Date = new Date()): Map<string, EntityPage> {
  const key = `${root}|${now.toISOString().slice(0, 10)}`;
  if (cached?.key !== key) cached = { key, pages: loadEntityPages(root, now) };
  return cached.pages;
}
