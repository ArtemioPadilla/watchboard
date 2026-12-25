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
 * They are virtual files: nothing is written back, the memory is the result.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { figureEs } from '../../src/lib/figure-es.js';
import { trackerNameEs } from '../../src/lib/tracker-names-es.js';
import { NAMES_FILE, FIGURES_FILE } from './priority.js';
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
  ]).filter((f) => locale !== 'es' || figureEs(f) === undefined);

  const file = (rel: string, texts: string[]): PendingFile => ({ slug, rel, patterns: ['texts[]'], data: { texts } });
  return [...(names.length ? [file(NAMES_FILE, names)] : []), ...(figures.length ? [file(FIGURES_FILE, figures)] : [])];
}
