/**
 * page-words.ts — the words of a topic's page that no translatable field holds.
 *
 * Two kinds. The topic's own names, in tracker.json: its short name, the
 * sections it renamed, its map's categories, the name of its latest chapter;
 * with them the title of an active topic's newest event, which stands beside
 * the name wherever the topic is listed (what you follow, the map's card).
 * And the figures that are written, not counted ("Blockade reinstated", "Up
 * 13% since the ceasefire"): a value is English data the locale file copies
 * (translation-fields.ts), so nothing ever asked for its translation. The page
 * looks both up in the translation memory, one by one (src/lib/local-text.ts);
 * this is what puts the missing ones in a run.
 *
 * And what the page shows before anything is pressed (`firstScreen`): those
 * texts have fields of their own, in files that are translated whole and wait
 * for months. On 24 Dec 2026 the page of Mexico in Spanish named its people in
 * English, and the five newest facts of climate were in English.
 *
 * They are virtual files: nothing is written back, the memory is the result.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { figureEs } from '../../src/lib/figure-es.js';
import { figureIn } from '../../src/lib/figure-fr-pt.js';
import { sourceLineLang } from '../../src/lib/figure-source.js';
import { trackerNameEs } from '../../src/lib/tracker-names-es.js';
import { selectLatestEvents } from '../../src/lib/latest-events.js';
import { sourceNote } from '../../src/lib/event-view.js';
import type { TimelineEra, TimelineEvent } from '../../src/lib/schemas.js';
import { flattenTimelineEvents, partitionYear } from '../../src/lib/timeline-utils.js';
import { VISIBLE_ROWS } from '../../src/lib/topic-view.js';
import { FIGURES_FILE, FIRST_FILE, NAMES_FILE } from './priority.js';
import type { PendingFile } from './string-table.js';

const read = (path: string): unknown => {
  try {
    return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : undefined;
  } catch {
    return undefined; // the validator's problem, not this one's
  }
};
const rows = (v: unknown): Record<string, unknown>[] => Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : [];
const words = (vs: unknown[]): string[] => [...new Set(vs.filter((v): v is string => typeof v === 'string' && /[a-z]{3}/i.test(v)))];

interface TrackerWords {
  status?: string;
  shortName?: string;
  eraLabel?: string;
  navSections?: { label?: string }[];
  tabs?: { label?: string }[];
  map?: { categories?: { label?: string }[] };
}

/** The first title of the newest day the topic has a file for. */
function newestTitle(dir: string): unknown {
  const events = join(dir, 'data', 'events');
  const days = existsSync(events) ? readdirSync(events).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort().reverse() : [];
  for (const day of days) {
    const title = rows(read(join(events, day)))[0]?.title;
    if (title) return title;
  }
  return undefined;
}

/** Days with news read for the newest facts: enough for the page's first rows, whatever a day holds. */
const DAYS_READ = 8;

/** What the topic's page shows before anything is pressed, whole: a fact has its page in Spanish only when all its text is. */
export function firstScreen(trackersDir: string, slug: string): PendingFile[] {
  const dir = join(trackersDir, slug, 'data');
  const list = <T>(file: string) => rows(read(join(dir, file))) as T[];
  const days = existsSync(join(dir, 'events')) ? readdirSync(join(dir, 'events')).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort().slice(-DAYS_READ) : [];
  const eras = list<TimelineEra>('timeline.json').filter((e) => Array.isArray(e.events));
  const daily = days.flatMap((d) => list<TimelineEvent>(`events/${d}`).map((e) => ({ ...e, year: partitionYear(e.year, d.slice(0, 10)) })));
  // One more than the rows: the headline above may tell one of them.
  const events = selectLatestEvents(flattenTimelineEvents([...eras, { era: '', events: daily }]).filter((e) => e.title), VISIBLE_ROWS.latest + 1);
  const data = {
    events: events.map((e) => ({ title: e.title, detail: e.detail, whyItMatters: e.whyItMatters, note: sourceNote(e.confidenceReason, 'en').text, captions: (e.media ?? []).map((m) => ({ text: m.caption })) })),
    chapters: eras.map((e) => ({ era: e.era })),
    people: list<{ role?: string; note?: string }>('political.json').slice(0, VISIBLE_ROWS.political).map(({ role, note }) => ({ role, note })),
    casualties: list<{ category?: string; note?: string }>('casualties.json').slice(0, VISIBLE_ROWS.casualties).map(({ category, note }) => ({ category, note })),
    description: (read(join(trackersDir, slug, 'tracker.json')) as { description?: string } | undefined)?.description,
  };
  const patterns = ['events[].title', 'events[].detail', 'events[].whyItMatters', 'events[].note', 'events[].captions[].text', 'chapters[].era', 'people[].role', 'people[].note', 'casualties[].category', 'casualties[].note', 'description'];
  return Object.values(data).some((v) => v?.length) ? [{ slug, rel: FIRST_FILE, patterns, data }] : [];
}

export function pageWords(trackersDir: string, slug: string, locale: string): PendingFile[] {
  const dir = join(trackersDir, slug);
  const config = read(join(dir, 'tracker.json')) as TrackerWords | undefined;
  if (!config) return [];
  const data = (file: string) => rows(read(join(dir, 'data', file)));

  const names = words([
    // The table is what the page reads first (local-text.ts `topicName`).
    locale === 'es' && trackerNameEs(slug) ? undefined : config.shortName,
    config.eraLabel,
    ...rows(config.navSections).map((n) => n.label),
    ...rows(config.tabs).map((t) => t.label),
    ...rows(config.map?.categories).map((c) => c.label),
    config.status === 'active' ? newestTitle(dir) : undefined,
  ]);
  const figures = words([
    ...data('kpis.json').flatMap((k) => [k.value, k.delta, (k.deltaDetail as { period?: string } | undefined)?.period]),
    ...data('casualties.json').flatMap((c) => [c.killed, c.injured]),
    ...data('econ.json').flatMap((e) => [e.value, e.change]),
    ...[...data('strike-targets.json'), ...data('retaliation.json')].map((s) => s.time),
    ...data('assets.json').map((a) => a.type),
  ]).filter((f) => (locale === 'es' ? figureEs(f) : locale === 'fr' || locale === 'pt' ? figureIn(f, locale) : undefined) === undefined);

  // The lines that say where a figure comes from, when they are more than a name (figure-source.ts).
  const lines = words(data('kpis.json').map((k) => k.source)).filter((s) => sourceLineLang(s));

  const file = (rel: string, texts: string[]): PendingFile => ({ slug, rel, patterns: ['texts[]'], data: { texts } });
  return [...(names.length ? [file(NAMES_FILE, names)] : []), ...(figures.length + lines.length ? [file(FIGURES_FILE, [...figures, ...lines])] : [])];
}
