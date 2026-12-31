/**
 * generate-api.ts — Generates static JSON API files in public/api/v1/
 *
 * Run: npx tsx scripts/generate-api.ts
 *
 * Produces:
 *   public/api/v1/trackers.json           — directory of all trackers
 *   public/api/v1/trackers/{slug}.json    — full tracker data per slug
 *   public/api/v1/breaking.json           — current breaking news items
 *   public/api/v1/kpis/{slug}.json        — KPIs for a tracker (`sourceUrl`: the page each comes from, null when none is recorded)
 *   public/api/v1/events/{slug}.json      — last 30 events for a tracker (each with `type` and its vocabulary `typeId`, ON-01; a source without a page says `linked: false`)
 *   public/api/v1/events/{slug}/{n}.json  — every event, 500 a page (src/lib/public-api.ts)
 *   public/api/v1/search-index.json       — flattened event titles for search
 *   public/api/v1/graph/…                 — ontology graph (ON-08): index, per-tracker
 *                                           neighbours/topics/entities/happenings, per-entity
 *                                           files, happenings by month (src/lib/ontology/graph-api.ts)
 *   public/api/v1/graph/explorer/…        — what the /graph/ explorer fetches: index, search entries,
 *                                           one file per node, story arcs (src/lib/ontology/explorer.ts)
 *
 * Every file starts with a `disclaimer` object (review item E6-01): the text
 * in this API is written by AI from cited sources, and an agent that quotes
 * it should be able to carry that label and the methodology link with it.
 */
import {
  readFileSync,
  writeFileSync,
  readdirSync,
  existsSync,
  mkdirSync,
  rmSync,
} from 'fs';
import { computeActivity, countKpiDeltas, type ActivityIndex } from '../src/lib/activity-index.js';
import { dataDate, withCheckedDay } from '../src/lib/figure-date.js';
import { deriveKpis, deriveMeta } from '../src/lib/day-count.js';
import { kpisInOrder } from '../src/lib/figures.js';
import { topicOpen } from '../src/lib/page-frame.js';
import type { KpiItem, Meta, TimelineEvent } from '../src/lib/schemas.js';
import { apiDisclaimer } from '../src/lib/ai-disclosure.js';
import { apiEvents, breakingItem, eventPages, pausedOf, type BreakingItem } from '../src/lib/public-api.js';
import { loadGraph } from '../src/lib/ontology/graph-node.js';
import { graphApiFiles } from '../src/lib/ontology/graph-api.js';
import { writeExplorerFiles } from '../src/lib/ontology/explorer-node.js';
import { join, dirname } from 'path';

const TRACKERS_DIR = join(process.cwd(), 'trackers');
const OUTPUT_DIR = join(process.cwd(), 'public', 'api', 'v1');

// ── Helpers ──

function readJSON(path: string): any {
  return JSON.parse(readFileSync(path, 'utf8'));
}

const DISCLAIMER = apiDisclaimer();

/** Writes one API file, with the AI disclaimer as its first key. */
/** When these files were made: in every one of them, for who has only that one. */
const GENERATED = new Date().toISOString();
function writeOut(relPath: string, data: Record<string, unknown>, compact = false): void {
  const full = join(OUTPUT_DIR, relPath);
  const dir = dirname(full);
  mkdirSync(dir, { recursive: true });
  writeFileSync(full, JSON.stringify({ disclaimer: DISCLAIMER, generated: GENERATED, ...data }, null, compact ? undefined : 2) + '\n');
}

interface TrackerConfig {
  slug: string;
  updateIntervalDays?: number;
  name: string;
  shortName: string;
  description: string;
  icon?: string;
  color?: string;
  status: string;
  temporal?: string;
  domain?: string;
  region?: string;
  country?: string;
  tags?: string[];
  /** Topic vocabulary ids (ontology/topics.json, ON-03). */
  topics?: string[];
  startDate: string;
  endDate?: string;
  eraLabel?: string;
  sections: string[];
  /** Written by Prune: the topic is paused (tracker-config.ts). */
  frozen?: { since: string; reason?: string };
  series?: { id: string; name: string; order?: number; isHub?: boolean };
}

interface MetaData {
  operationName?: string;
  dayCount?: number;
  dateline?: string;
  heroHeadline?: string;
  heroSubtitle?: string;
  footerNote?: string;
  lastUpdated?: string;
  breaking?: boolean;
}

interface DigestEntry {
  date: string;
  title: string;
  summary: string;
  sectionsUpdated: string[];
  source?: string;
  eventIds?: string[];
  provenance?: { generatedAt?: string };
}

interface TimelineEra {
  era: string;
  events: TimelineEvent[];
}

// ── Month name resolution for event dates ──
const MONTH_MAP: Record<string, string> = {
  '01': 'Jan', '02': 'Feb', '03': 'Mar', '04': 'Apr',
  '05': 'May', '06': 'Jun', '07': 'Jul', '08': 'Aug',
  '09': 'Sep', '10': 'Oct', '11': 'Nov', '12': 'Dec',
};

// ── Load tracker data from filesystem ──

function loadTrackerSlugs(): string[] {
  return readdirSync(TRACKERS_DIR).filter((d) => {
    const p = join(TRACKERS_DIR, d, 'tracker.json');
    return existsSync(p);
  });
}

function loadConfig(slug: string): TrackerConfig {
  return readJSON(join(TRACKERS_DIR, slug, 'tracker.json'));
}

function safeReadJSON(path: string, fallback: any = []): any {
  return existsSync(path) ? readJSON(path) : fallback;
}

function loadDailyEvents(slug: string): TimelineEvent[] {
  const eventsDir = join(TRACKERS_DIR, slug, 'data', 'events');
  if (!existsSync(eventsDir)) return [];

  return readdirSync(eventsDir)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .flatMap((file) => {
      const events: TimelineEvent[] = readJSON(join(eventsDir, file));
      const match = file.match(/^(\d{4})-(\d{2})-(\d{2})\.json$/);
      if (match) {
        const [, fileYear, fileMon, fileDay] = match;
        const monLabel = MONTH_MAP[fileMon];
        const day = String(Number(fileDay));
        for (const ev of events) {
          if (/^\d{4}$/.test(ev.year)) {
            ev.year = `${monLabel} ${day}, ${fileYear}`;
          } else if (
            /^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+\d{1,2}$/i.test(
              ev.year,
            )
          ) {
            ev.year = `${ev.year}, ${fileYear}`;
          }
        }
      }
      return events;
    });
}

function loadTimeline(slug: string, eraLabel?: string): TimelineEra[] {
  const timelinePath = join(TRACKERS_DIR, slug, 'data', 'timeline.json');
  const eras: TimelineEra[] = safeReadJSON(timelinePath, []);
  const dailyEvents = loadDailyEvents(slug);
  if (dailyEvents.length > 0) {
    eras.push({ era: eraLabel || 'Events', events: dailyEvents });
  }
  return eras;
}

// ── Main generation ──

async function generate(): Promise<void> {
  console.log('Generating static JSON API...');

  // Clean output directory to remove stale files from renamed/removed trackers
  if (existsSync(OUTPUT_DIR)) {
    rmSync(OUTPUT_DIR, { recursive: true });
  }
  mkdirSync(OUTPUT_DIR, { recursive: true });

  const slugs = loadTrackerSlugs();
  const trackerIndex: Array<{
    slug: string;
    name: string;
    shortName: string;
    description: string;
    icon?: string;
    color?: string;
    domain?: string;
    region?: string;
    country?: string;
    status: string;
    paused: boolean;
    pausedSince?: string;
    pausedReason?: string;
    temporal?: string;
    tags?: string[];
    topics?: string[];
    startDate: string;
    endDate?: string;
    lastUpdated?: string;
    dayCount?: number;
    breaking?: boolean;
    /** Activity index (plan E7): 0-100 plus the factors behind it. */
    activity?: ActivityIndex;
  }> = [];

  const breakingItems: BreakingItem[] = [];

  const searchIndex: Array<{
    slug: string;
    id: string;
    title: string;
    /** null before the year 1000. */
    date: string | null;
    when: string;
    type: string;
    typeId: string;
  }> = [];

  const buildNow = new Date();
  for (const slug of slugs) {
    const config = loadConfig(slug);
    if (config.status === 'draft') continue;

    const dataDir = join(TRACKERS_DIR, slug, 'data');
    // Day count, dateline and day-counter KPIs from startDate, as on the pages
    // (day-count.ts): the stored values are only a fallback.
    const meta: MetaData = deriveMeta(
      safeReadJSON(join(dataDir, 'meta.json'), {}) as Meta,
      config,
      buildNow,
    );
    const storedKpis = safeReadJSON(join(dataDir, 'kpis.json'));
    const kpis = Array.isArray(storedKpis)
      ? withCheckedDay(kpisInOrder(deriveKpis(storedKpis as KpiItem[], config, buildNow), buildNow, topicOpen(config, buildNow.toISOString().slice(0, 10))), buildNow.toISOString().slice(0, 10))
        // Said, not left out: a figure without a page is one nobody can check from here.
        .map((k) => ({ ...k, sourceUrl: k.sourceUrl ?? null, dataDate: k.dayCounter ? null : dataDate(k.source, k.lastUpdated) }))
      : storedKpis;
    const digests: DigestEntry[] = safeReadJSON(join(dataDir, 'digests.json'));
    const timeline = loadTimeline(slug, config.eraLabel);
    const allEvents = apiEvents(timeline, buildNow.toISOString().slice(0, 10), slug);
    // The activity index counts days; an event known by its month has none.
    const datedEvents = allEvents.filter((e): e is typeof e & { date: string } => !!e.date && !e.dateEnd);

    // ── trackers/{slug}.json — full tracker data
    writeOut(`trackers/${slug}.json`, {
      config: {
        slug: config.slug,
        name: config.name,
        shortName: config.shortName,
        description: config.description,
        icon: config.icon,
        color: config.color,
        domain: config.domain,
        region: config.region,
        country: config.country,
        status: config.status,
        ...pausedOf(config),
        temporal: config.temporal,
        tags: config.tags,
        topics: config.topics,
        startDate: config.startDate,
        endDate: config.endDate,
        series: config.series,
      },
      meta,
      kpis,
      latestDigest: digests[0] ?? null,
      recentEvents: allEvents.slice(0, 30),
      eventCount: allEvents.length,
    });

    // ── kpis/{slug}.json
    writeOut(`kpis/${slug}.json`, {
      slug,
      lastUpdated: meta.lastUpdated ?? null,
      kpis,
    });

    // ── events/{slug}.json — last 30, and all of them by pages
    const pages = eventPages(slug, allEvents);
    for (const p of pages) writeOut(p.path, p.data, true);
    writeOut(`events/${slug}.json`, {
      slug,
      total: allEvents.length,
      all: pages.map((p) => `/api/v1/${p.path}`),
      events: allEvents.slice(0, 30),
    });

    // ── Tracker index entry
    trackerIndex.push({
      slug: config.slug,
      name: config.name,
      shortName: config.shortName,
      description: config.description,
      icon: config.icon,
      color: config.color,
      domain: config.domain,
      region: config.region,
      country: config.country,
      status: config.status,
      ...pausedOf(config),
      temporal: config.temporal,
      tags: config.tags,
      topics: config.topics,
      startDate: config.startDate,
      endDate: config.endDate,
      lastUpdated: meta.lastUpdated ?? undefined,
      dayCount: meta.dayCount ?? undefined,
      breaking: meta.breaking ?? undefined,
      activity: computeActivity({
        events: datedEvents,
        breaking: meta.breaking,
        lastUpdated: meta.lastUpdated ?? null,
        sectionsUpdatedCount: digests[0]?.sectionsUpdated?.length ?? 0,
        kpiDeltaCount: countKpiDeltas(Array.isArray(kpis) ? kpis : []),
        latestDigestDate: digests[0]?.date ?? null,
        temporal: config.temporal,
        updateIntervalDays: config.updateIntervalDays,
      }),
    });

    // ── Breaking
    const urgent = breakingItem({ config, meta, digests, events: allEvents }, buildNow);
    if (urgent) breakingItems.push(urgent);

    // ── Search index
    for (const ev of allEvents) {
      searchIndex.push({
        slug: config.slug,
        id: ev.id,
        title: ev.title,
        date: ev.date,
        when: ev.when,
        type: ev.type,
        typeId: ev.typeId,
      });
    }

    console.log(`  ✓ ${slug} (${allEvents.length} events, ${kpis.length} KPIs)`);
  }

  // Sort index: active first, then alphabetical
  trackerIndex.sort((a, b) => {
    if (a.status !== b.status) return a.status === 'active' ? -1 : 1;
    return a.name.localeCompare(b.name);
  });

  // ── trackers.json — directory
  writeOut('trackers.json', {
    generated: new Date().toISOString(),
    count: trackerIndex.length,
    trackers: trackerIndex,
  });

  // ── breaking.json
  breakingItems.sort((a, b) => b.breakingSince.localeCompare(a.breakingSince));
  writeOut('breaking.json', {
    generated: new Date().toISOString(),
    count: breakingItems.length,
    items: breakingItems,
  });

  // ── search-index.json
  // Sort newest first
  searchIndex.sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''));
  writeOut('search-index.json', {
    generated: new Date().toISOString(),
    count: searchIndex.length,
    events: searchIndex,
  });

  // ── graph/… — ontology graph (ON-08). Reads ontology/ and tracker.json only;
  // drafts are dropped inside buildGraph.
  const { input: graphInput, graph } = loadGraph(process.cwd());
  const graphFiles = graphApiFiles(graph, new Date().toISOString());
  for (const f of graphFiles) writeOut(f.path, f.data);
  console.log(
    `  ✓ graph (${graph.trackers.size} trackers, ${graph.entities.size} entities, ${graph.happenings.size} happenings; ${graphFiles.length} files)`,
  );
  // graph/explorer/… — what the /graph/ explorer fetches node by node (src/lib/ontology/explorer.ts).
  const explorer = await writeExplorerFiles(process.cwd(), OUTPUT_DIR, graphInput, graph, DISCLAIMER);
  console.log(`  ✓ graph explorer (${explorer.files} files, ${(explorer.bytes / 1e6).toFixed(1)} MB, ${explorer.output.arcs.length} arcs)`);

  console.log(`\nAPI generated: ${trackerIndex.length} trackers, ${searchIndex.length} events`);
  console.log(`Output: ${OUTPUT_DIR}`);
}

await generate();
