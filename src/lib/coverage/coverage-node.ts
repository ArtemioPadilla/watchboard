/**
 * coverage/coverage-node.ts — file access for story coverage (W10): the
 * outlet registry, the monthly coverage files and a tracker's living
 * summary. Read once per process (memoised); paths from process.cwd(), like
 * the other build-time loaders (a path from import.meta.url points into
 * dist/ in the static build).
 */
import fs from 'node:fs';
import path from 'node:path';
import type { StoryCoverage } from './cluster';
import { emptySummary, SummaryFileSchema, type SummaryFile } from './bullets';
import { indexRegistry, lookupOutlet, OutletRegistrySchema, type OutletIndex, type OutletRecord } from './outlets';
import { hostOf } from '../source-tiers';
import { buildStoryView, hasCoverage, type StoryView } from './story-view';
import { MIN_OUTLETS } from './perspectives';

export const COVERAGE_DIR = 'ontology/coverage';
export const REGISTRY_PATH = 'src/data/outlets.json';
export const summaryPath = (slug: string): string => `trackers/${slug}/data/coverage/summary.json`;

export interface CoverageFile {
  version: 1;
  month: string;
  updatedAt: string | null;
  stories: Record<string, StoryCoverage>;
}

export const storyKey = (tracker: string, eventId: string): string => `${tracker}/${eventId}`;

let registryMemo: { root: string; idx: OutletIndex } | null = null;
export function loadOutletIndex(root = process.cwd()): OutletIndex {
  if (registryMemo?.root === root) return registryMemo.idx;
  const p = path.join(root, REGISTRY_PATH);
  const outlets: OutletRecord[] = fs.existsSync(p) ? OutletRegistrySchema.parse(JSON.parse(fs.readFileSync(p, 'utf8'))).outlets : [];
  registryMemo = { root, idx: indexRegistry(outlets) };
  return registryMemo.idx;
}

/** The registry record behind a coverage item (by its outlet id, URL host or name). */
const byIdMemo = new WeakMap<OutletIndex, Map<string, OutletRecord>>();
export function outletOf(idx: OutletIndex, item: { outlet: string; url: string | null; name: string; via?: string }): OutletRecord | null {
  let byId = byIdMemo.get(idx);
  if (!byId) byIdMemo.set(idx, (byId = new Map(idx.all.map((o) => [o.id, o]))));
  return byId.get(item.outlet) ?? lookupOutlet(idx, { host: item.via ? null : hostOf(item.url ?? undefined), name: item.name });
}

export function readCoverageFile(file: string): CoverageFile | null {
  if (!fs.existsSync(file)) return null;
  try {
    const j = JSON.parse(fs.readFileSync(file, 'utf8')) as CoverageFile;
    return j?.version === 1 && j.stories ? j : null;
  } catch {
    return null;
  }
}

let storiesMemo: { root: string; map: Map<string, StoryCoverage> } | null = null;
/** Every stored story, keyed `tracker/eventId`. */
export function loadAllCoverage(root = process.cwd()): Map<string, StoryCoverage> {
  if (storiesMemo?.root === root) return storiesMemo.map;
  const map = new Map<string, StoryCoverage>();
  const dir = path.join(root, COVERAGE_DIR);
  if (fs.existsSync(dir)) {
    for (const f of fs.readdirSync(dir).filter((x) => /^\d{4}-\d{2}\.json$/.test(x)).sort()) {
      const file = readCoverageFile(path.join(dir, f));
      for (const [k, s] of Object.entries(file?.stories ?? {})) map.set(k, s);
    }
  }
  storiesMemo = { root, map };
  return map;
}

/** Where a headline was found, not who wrote it: Google News is no outlet. */
const AGGREGATOR = /^(?:google news|yahoo(?: news)?|msn|news\.google\.com)$/i;
const outletsOnly = (s: StoryCoverage): StoryCoverage => ({ ...s, items: s.items.filter((i) => !AGGREGATOR.test(i.name.trim())) });

const summaryMemo = new Map<string, SummaryFile>();
/** A tracker's living summaries. `fresh` skips the per-process memo (scripts that rewrite the file). */
export function readSummary(slug: string, root = process.cwd(), { fresh = false }: { fresh?: boolean } = {}): SummaryFile {
  const p = path.join(root, summaryPath(slug));
  const hit = fresh ? undefined : summaryMemo.get(p);
  if (hit) return hit;
  let file = emptySummary();
  if (fs.existsSync(p)) {
    try { file = SummaryFileSchema.parse(JSON.parse(fs.readFileSync(p, 'utf8'))); } catch { /* invalid: shown as empty */ }
  }
  summaryMemo.set(p, file);
  return file;
}

/** The coverage section of one event page, or null when there is nothing to show. */
export function coverageViewFor(slug: string, eventId: string, storyCountry: string | null, locale: 'en' | 'es' = 'en', root = process.cwd()): StoryView | null {
  const stored = loadAllCoverage(root).get(storyKey(slug, eventId));
  const story = stored ? outletsOnly(stored) : null;
  const bullets = readSummary(slug, root).events[eventId]?.bullets ?? [];
  if (!story && !bullets.length) return null;
  const idx = loadOutletIndex(root);
  const view = buildStoryView(story, bullets, (i) => outletOf(idx, i), storyCountry, locale);
  return hasCoverage(view) ? view : null;
}

/** The numbers /methodology/ quotes about story coverage, read from the code and the registry. */
export function coverageMethodNumbers(root = process.cwd()) {
  const idx = loadOutletIndex(root);
  return {
    outlets: idx.all.length,
    matched: idx.all.filter((o) => o.wikidata).length,
    withCountry: idx.all.filter((o) => o.country).length,
    withOwnership: idx.all.filter((o) => o.ownership !== 'unknown').length,
    withLean: idx.all.filter((o) => o.lean).length,
  };
}

export interface CoverageIndexRow {
  tracker: string;
  trackerName: string;
  eventId: string;
  date: string;
  title: string;
  outlets: number;
  regions: number;
  gaps: string[];
  updatedAt: string | null;
}

/**
 * Stories of the last `days` days with at least MIN_OUTLETS outlets, most
 * covered first: the /coverage/ page. Titles come from the event files;
 * a story whose event is gone is skipped.
 */
export function coverageIndex(trackers: { slug: string; shortName?: string; name: string; country?: string; status?: string }[], opts: { days?: number; now?: Date; locale?: 'en' | 'es'; root?: string } = {}): CoverageIndexRow[] {
  const root = opts.root ?? process.cwd();
  const now = opts.now ?? new Date();
  const since = new Date(now.getTime() - (opts.days ?? 14) * 864e5).toISOString().slice(0, 10);
  const bySlug = new Map(trackers.filter((t) => t.status !== 'draft').map((t) => [t.slug, t]));
  const idx = loadOutletIndex(root);
  const titles = new Map<string, string>();
  const rows: CoverageIndexRow[] = [];
  for (const s of [...loadAllCoverage(root).values()].map(outletsOnly)) {
    const t = bySlug.get(s.tracker);
    if (!t || s.date < since || s.items.length < MIN_OUTLETS) continue;
    const file = path.join(root, 'trackers', s.tracker, 'data/events', `${s.date}.json`);
    if (!titles.has(file)) {
      try {
        for (const e of JSON.parse(fs.readFileSync(file, 'utf8')) as { id: string; title: string }[]) titles.set(`${file}#${e.id}`, e.title);
      } catch { /* missing partition */ }
      titles.set(file, '');
    }
    const title = titles.get(`${file}#${s.eventId}`);
    if (!title) continue;
    const view = buildStoryView(s, [], (i) => outletOf(idx, i), t.country ?? null, opts.locale ?? 'en');
    rows.push({
      tracker: s.tracker,
      trackerName: t.shortName ?? t.name,
      eventId: s.eventId,
      date: s.date,
      title,
      outlets: view.outletCount,
      regions: new Set(view.items.map((i) => i.region).filter(Boolean)).size,
      gaps: view.gaps.map((g) => g.text),
      updatedAt: s.updatedAt,
    });
  }
  return rows.sort((a, b) => b.outlets - a.outlets || b.date.localeCompare(a.date) || a.tracker.localeCompare(b.tracker));
}
