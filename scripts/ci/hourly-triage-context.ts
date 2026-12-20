#!/usr/bin/env tsx
/**
 * hourly-triage-context.ts — the two reference files the hourly triage agent
 * reads next to the candidates (AI-03, audits/prompts-ia.md §4.3 / §6.3).
 *
 *   <out-dir>/tracker-catalog.json     every tracker: slug, name, description,
 *                                      status, temporal, domain, region
 *   <out-dir>/hourly-context-urls.json {slug: [source URLs cited by events
 *                                      filed in the last <days> days]}
 *   <out-dir>/hourly-context-unverified.json {slug: [titles of those events
 *                                      marked "unverified"]} — a same-story
 *                                      item from another outlet is their
 *                                      second source, not a duplicate
 *                                      (2026-12-20, round-3 audit agents #4)
 *
 * Before this the agent saw only `matchedTracker` (a keyword guess) and the
 * slugs that happened to have recent events, so it could not move an item to
 * the right tracker (MH370 filed under mh17-shootdown) or tell whether a
 * "new_tracker" story was already covered. Its only dedupe input was up to 10
 * titles per tracker, which catches near-identical titles and nothing else;
 * the URLs let it drop a story whose article is already cited.
 *
 * Usage: npx tsx scripts/ci/hourly-triage-context.ts [--trackers <dir>] [--out <dir>] [--days 3]
 * Fails (exit 1) on an empty catalog: an agent told to pick from a catalog
 * that is not there would guess slugs, and parse-triage-plan.ts would then
 * drop every one of them while the run stays green.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export interface CatalogEntry {
  slug: string;
  name: string;
  description: string;
  status: string;
  temporal: string;
  domain?: string;
  region?: string;
}

/** Descriptions are context for picking a slug, not content: keep the file small. */
export const DESCRIPTION_MAX = 200;
/** Per tracker; the newest files are read first. */
export const URLS_PER_TRACKER = 40;

const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);

function readJson(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return undefined;
  }
}

/** Every readable tracker.json under `trackersDir`, sorted by slug. Drafts included, marked by status. */
export function buildTrackerCatalog(trackersDir: string): CatalogEntry[] {
  if (!existsSync(trackersDir)) return [];
  const out: CatalogEntry[] = [];
  for (const dir of readdirSync(trackersDir).sort()) {
    const cfg = readJson(join(trackersDir, dir, 'tracker.json'));
    if (!cfg || typeof cfg !== 'object') continue;
    const c = cfg as Record<string, unknown>;
    const slug = str(c.slug) ?? dir;
    const description = str(c.description) ?? '';
    out.push({
      slug,
      name: str(c.name) ?? slug,
      description: description.length > DESCRIPTION_MAX ? `${description.slice(0, DESCRIPTION_MAX - 1)}…` : description,
      status: str(c.status) ?? 'unknown',
      temporal: str(c.temporal) ?? 'live',
      ...(str(c.domain) ? { domain: str(c.domain) } : {}),
      ...(str(c.region) ? { region: str(c.region) } : {}),
    });
  }
  return out;
}

const DAY_FILE = /^(\d{4}-\d{2}-\d{2})\.json$/;

/**
 * Source URLs of events in the daily partitions dated from the UTC day `days`
 * days before `now` onwards (by file name).
 */
export function recentSourceUrls(trackersDir: string, now: Date, days = 3): Record<string, string[]> {
  // Whole UTC days: the partition for the day `days` ago counts in full.
  const cutoffDay = new Date(now.getTime() - days * 86_400_000).toISOString().slice(0, 10);
  const result: Record<string, string[]> = {};
  if (!existsSync(trackersDir)) return result;
  for (const slug of readdirSync(trackersDir).sort()) {
    const evDir = join(trackersDir, slug, 'data', 'events');
    if (!existsSync(evDir)) continue;
    const files = readdirSync(evDir)
      .filter((f) => {
        const m = f.match(DAY_FILE);
        return !!m && m[1] >= cutoffDay;
      })
      .sort()
      .reverse();
    const urls = new Set<string>();
    for (const f of files) {
      const events = readJson(join(evDir, f));
      if (!Array.isArray(events)) continue;
      for (const e of events) {
        const sources = e && typeof e === 'object' ? (e as Record<string, unknown>).sources : undefined;
        if (!Array.isArray(sources)) continue;
        for (const s of sources) {
          const url = s && typeof s === 'object' ? str((s as Record<string, unknown>).url) : undefined;
          if (url && /^https?:\/\//i.test(url)) urls.add(url);
        }
      }
      if (urls.size >= URLS_PER_TRACKER) break;
    }
    if (urls.size > 0) result[slug] = [...urls].slice(0, URLS_PER_TRACKER);
  }
  return result;
}

/** Per tracker; the newest files are read first. */
export const UNVERIFIED_PER_TRACKER = 15;

/** Titles of events marked `status: "unverified"` in the partitions of the last `days` days. */
export function recentUnverifiedTitles(trackersDir: string, now: Date, days = 3): Record<string, string[]> {
  const cutoffDay = new Date(now.getTime() - days * 86_400_000).toISOString().slice(0, 10);
  const result: Record<string, string[]> = {};
  if (!existsSync(trackersDir)) return result;
  for (const slug of readdirSync(trackersDir).sort()) {
    const evDir = join(trackersDir, slug, 'data', 'events');
    if (!existsSync(evDir)) continue;
    const titles: string[] = [];
    for (const f of readdirSync(evDir).filter((f) => (f.match(DAY_FILE)?.[1] ?? '') >= cutoffDay).sort().reverse()) {
      const events = readJson(join(evDir, f));
      if (!Array.isArray(events)) continue;
      for (const e of events) {
        const o = e && typeof e === 'object' ? (e as Record<string, unknown>) : null;
        const title = str(o?.title);
        if (o?.status === 'unverified' && title) titles.push(title);
      }
      if (titles.length >= UNVERIFIED_PER_TRACKER) break;
    }
    if (titles.length) result[slug] = titles.slice(0, UNVERIFIED_PER_TRACKER);
  }
  return result;
}

function arg(argv: string[], flag: string): string | undefined {
  const i = argv.indexOf(flag);
  return i >= 0 ? argv[i + 1] : undefined;
}

export function main(argv: string[], now = new Date(), log: (s: string) => void = console.log): number {
  const trackersDir = resolve(arg(argv, '--trackers') ?? 'trackers');
  const outDir = resolve(arg(argv, '--out') ?? '/tmp');
  const days = Number(arg(argv, '--days') ?? 3);

  const catalog = buildTrackerCatalog(trackersDir);
  if (catalog.length === 0) {
    log(`::error::no tracker.json found under ${trackersDir}; refusing to give the triage agent an empty catalog`);
    return 1;
  }
  const urls = recentSourceUrls(trackersDir, now, Number.isFinite(days) && days > 0 ? days : 3);

  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, 'tracker-catalog.json'), JSON.stringify(catalog, null, 1));
  writeFileSync(join(outDir, 'hourly-context-urls.json'), JSON.stringify(urls, null, 1));
  const unverified = recentUnverifiedTitles(trackersDir, now, Number.isFinite(days) && days > 0 ? days : 3);
  writeFileSync(join(outDir, 'hourly-context-unverified.json'), JSON.stringify(unverified, null, 1));
  const active = catalog.filter((c) => c.status === 'active').length;
  const urlCount = Object.values(urls).reduce((n, u) => n + u.length, 0);
  const unverifiedCount = Object.values(unverified).reduce((n, t) => n + t.length, 0);
  log(`Tracker catalog: ${catalog.length} trackers (${active} active); recent source URLs: ${urlCount} across ${Object.keys(urls).length} trackers; unverified events: ${unverifiedCount}`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2));
}
