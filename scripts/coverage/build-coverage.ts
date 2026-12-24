#!/usr/bin/env tsx
/**
 * build-coverage.ts — link tracker events to the headlines that covered the
 * same story (W10) and write ontology/coverage/YYYY-MM.json. No model.
 *
 * Inputs: the scan triage logs on state/light-scan (main file plus the
 * weekly archives; `npx tsx scripts/ci/state-branch.ts pull light-scan`
 * first), the event partitions of the last `--days` days (default 21) of
 * every non-draft tracker, and the outlet registry (src/data/outlets.json).
 * Rules: src/lib/coverage/cluster.ts.
 *
 * One writer: the coverage workflow (.github/workflows/coverage.yml). Each
 * run recomputes the window and keeps stored items whose headline has aged
 * out of the logs, so a story's coverage only grows. A story is stored once
 * it has two outlets or a headline match; files of months older than
 * `--retain-months` (default 12) are deleted. The file's `updatedAt` is the
 * newest sighting it holds, so a run that finds nothing new writes the same
 * bytes and the workflow commits nothing.
 *
 * Usage: npx tsx scripts/coverage/build-coverage.ts [--days 21] [--retain-months 12] [--dry-run] [--require-logs]
 */
import fs from 'node:fs';
import path from 'node:path';
import { publisherOf } from '../lib/alert-format';
import { classifySource, hostOf, type Tier, isAggregatorHost, outletBehindGoogleNews } from '../../src/lib/source-tiers';
import { buildCoverage, buildPool, mergeStored, urlKey, type CoverageEventInput, type HeadlineInput, type OutletResolver, type StoryCoverage } from '../../src/lib/coverage/cluster';
import { lookupOutlet, type OutletIndex } from '../../src/lib/coverage/outlets';
import { COVERAGE_DIR, loadOutletIndex, readCoverageFile, storyKey, type CoverageFile } from '../../src/lib/coverage/coverage-node';

const ROOT = process.cwd();
const args = process.argv.slice(2);
const num = (flag: string, d: number) => (args.includes(flag) ? Number(args[args.indexOf(flag) + 1]) || d : d);
const DAYS = num('--days', 21);
const RETAIN = num('--retain-months', 12);
const DRY = args.includes('--dry-run');
const REQUIRE_LOGS = args.includes('--require-logs');

interface TriageFile { entries: { timestamp: string; candidate: { title: string; url: string; source?: string; timestamp?: string; sourceTier?: number; matchedTracker?: string | null; alsoTrackers?: string[] } }[] }

export function readHeadlines(dir: string): HeadlineInput[] {
  const out: HeadlineInput[] = [];
  if (!fs.existsSync(dir)) return out;
  for (const f of fs.readdirSync(dir).filter((x) => /^triage-log(-\d{4}-W\d\d)?\.json$/.test(x)).sort()) {
    let j: TriageFile;
    try { j = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch { continue; }
    for (const e of j.entries ?? []) {
      const c = e.candidate;
      if (!c?.title || !c.url) continue;
      out.push({
        title: c.title,
        url: c.url,
        source: c.source,
        publishedAt: c.timestamp,
        seenAt: e.timestamp,
        tierHint: c.sourceTier,
        trackers: [c.matchedTracker, ...(c.alsoTrackers ?? [])].filter((x): x is string => !!x),
      });
    }
  }
  return out;
}

export function readEvents(root: string, since: string): CoverageEventInput[] {
  const out: CoverageEventInput[] = [];
  for (const slug of fs.readdirSync(path.join(root, 'trackers')).sort()) {
    let cfg: { status?: string };
    try { cfg = JSON.parse(fs.readFileSync(path.join(root, 'trackers', slug, 'tracker.json'), 'utf8')); } catch { continue; }
    if (cfg.status === 'draft') continue;
    const dir = path.join(root, 'trackers', slug, 'data/events');
    if (!fs.existsSync(dir)) continue;
    for (const f of fs.readdirSync(dir).sort()) {
      if (!/^\d{4}-\d{2}-\d{2}\.json$/.test(f) || f.slice(0, 10) < since) continue;
      let evs: { id?: string; title?: string; sources?: { url?: string; name?: string; tier?: number }[] }[];
      try { evs = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch { continue; }
      for (const e of Array.isArray(evs) ? evs : []) if (e?.id && e.title) out.push({ tracker: slug, id: e.id, date: f.slice(0, 10), title: e.title, sources: e.sources ?? [] });
    }
  }
  return out;
}

const worse = (a: Tier, b: number | undefined): Tier => (b && b > a ? (Math.min(b, 4) as Tier) : a);

/** Who published an item: the fixed tier table for the tier, the registry for identity, country and language. */
export function makeResolver(idx: OutletIndex): OutletResolver {
  return (i) => {
    if (i.url && !i.title) {
      // A cited event source: its own tier, never better than the table allows.
      const cls = classifySource({ name: i.name, url: i.url });
      const host = hostOf(i.url);
      const rec = isAggregatorHost(host ?? '') ? lookupOutlet(idx, { name: outletBehindGoogleNews(i.name) ?? i.name }) : lookupOutlet(idx, { host, name: i.name });
      const tier = worse(cls.bestTier, i.tier ?? 4);
      return { key: rec?.id ?? (host ?? (i.name ?? 'unknown').toLowerCase()), name: rec?.name ?? i.name ?? host ?? 'unknown', tier, country: rec?.country ?? null, lang: rec?.language ?? null };
    }
    if (!i.url) {
      const rec = lookupOutlet(idx, { name: i.name });
      const tier = worse(classifySource({ name: i.name }).bestTier, i.tier ?? 4);
      return { key: rec?.id ?? (i.name ?? 'unknown').toLowerCase(), name: rec?.name ?? i.name ?? 'unknown', tier, country: rec?.country ?? null, lang: rec?.language ?? null };
    }
    const p = publisherOf({ title: i.title ?? '', url: i.url, source: i.source, sourceTier: i.tierHint as 1 | 2 | 3 | undefined });
    const isBsky = /(^|\/\/)bsky\.app\//.test(i.url);
    const rec = p.via || isBsky ? lookupOutlet(idx, { host: isBsky && p.name.includes('.') ? p.name : null, name: p.name }) : lookupOutlet(idx, { host: hostOf(i.url), name: p.name });
    let tier = p.outletTier as Tier;
    // A Google News item naming an outlet the registry knows: that outlet's own tier.
    if (p.via && rec?.domains[0]) tier = classifySource({ url: `https://${rec.domains[0]}/` }).bestTier;
    // One naming an outlet the registry does not know: the tier its own site
    // would get, not the aggregator's 4 (Vox, Euronews.com and 120 others
    // showed T4 beside AP at T2 on 2026-12-20). viaOutletTier() keeps 4 for a
    // name that is itself an aggregator, a social platform or Google News.
    else if (p.via) tier = viaOutletTier(p.name, p.via);
    // An outlet the table does not list is tier 3 at best in coverage counts.
    if (tier < 3 && classifySource({ url: rec?.domains[0] ? `https://${rec.domains[0]}/` : i.url }).kind === 'unknown') tier = 3;
    return { key: rec?.id ?? p.key, name: rec?.name ?? p.name, tier, country: rec?.country ?? null, lang: rec?.language ?? null, ...(p.via ? { via: p.via } : {}) };
  };
}

/**
 * The coverage tier of an outlet an aggregator names but the registry does
 * not know: what its own URL would get from the fixed table (a listed outlet
 * 2, any other news site 3), and 4 when the name is the aggregator itself, a
 * social platform, a wiki or another aggregator. Alerts stay stricter
 * (publisherOf keeps such an outlet at 4 for the public-alert bar).
 */
export function viaOutletTier(name: string, via: string): Tier {
  const n = name.trim();
  if (!n || n.toLowerCase() === via.toLowerCase()) return 4;
  const looksHost = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(n);
  const c = looksHost ? classifySource({ url: `https://${n.toLowerCase()}/` }) : classifySource({ name: n });
  if (c.kind === 'aggregator' || c.kind === 'social' || c.kind === 'reference') return 4;
  if (c.kind === 'major-outlet') return 2;
  return 3;
}

/** Items kept from earlier runs were tiered before viaOutletTier: raise them too. */
export function retierViaItems(story: StoryCoverage): StoryCoverage {
  return { ...story, items: story.items.map((i) => (i.via && i.tier === 4 ? { ...i, tier: viaOutletTier(i.name, i.via) } : i)) };
}

/** Stored when it says more than the event's single cited source. */
export const worthStoring = (s: StoryCoverage): boolean => s.items.length >= 2 || s.items.some((i) => i.match === 'headline');

function main(): void {
  const hourly = path.join(ROOT, 'public/_hourly');
  const headlines = readHeadlines(hourly);
  if (!headlines.length) {
    const msg = 'no triage log found: pull state/light-scan first (scripts/ci/state-branch.ts pull light-scan)';
    if (REQUIRE_LOGS) { console.error(`::error::${msg}`); process.exit(1); }
    console.warn(`::warning::${msg}`);
  }
  const now = new Date();
  const since = new Date(now.getTime() - DAYS * 864e5).toISOString().slice(0, 10);
  const events = readEvents(ROOT, since);
  const idx = loadOutletIndex(ROOT);
  const pool = buildPool(headlines);
  const poolUrls = new Set(pool.headlines.map((h) => urlKey(h.url)).filter((x): x is string => !!x));
  const fresh = buildCoverage(events, pool, { resolve: makeResolver(idx) });

  const dir = path.join(ROOT, COVERAGE_DIR);
  const files = new Map<string, CoverageFile>();
  const fileFor = (month: string): CoverageFile => {
    let f = files.get(month);
    if (!f) {
      f = readCoverageFile(path.join(dir, `${month}.json`)) ?? { version: 1, month, updatedAt: null, stories: {} };
      files.set(month, f);
    }
    return f;
  };
  let stored = 0;
  let links = 0;
  for (const s of fresh) {
    const f = fileFor(s.date.slice(0, 7));
    const k = storyKey(s.tracker, s.eventId);
    const merged = retierViaItems(mergeStored(s, f.stories[k], poolUrls));
    if (worthStoring(merged)) {
      f.stories[k] = merged;
      stored++;
      links += merged.items.filter((i) => i.match === 'headline').length;
    } else delete f.stories[k];
  }
  const cutoff = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - RETAIN, 1)).toISOString().slice(0, 7);
  const expired = fs.existsSync(dir) ? fs.readdirSync(dir).filter((x) => /^\d{4}-\d{2}\.json$/.test(x) && x.slice(0, 7) < cutoff) : [];

  const outlets = new Set(fresh.flatMap((s) => s.items.map((i) => i.outlet)));
  const multi = fresh.filter((s) => s.items.length >= 3).length;
  const summary = { headlines: pool.headlines.length, events: events.length, storiesStored: stored, headlineLinks: links, storiesWith3Outlets: multi, outlets: outlets.size, expiredFiles: expired.length };
  console.log(JSON.stringify(summary));
  if (process.env.GITHUB_STEP_SUMMARY) {
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### Story coverage\n\n| | |\n|---|---|\n${Object.entries(summary).map(([k, v]) => `| ${k} | ${v} |`).join('\n')}\n`);
  }
  if (DRY) return;
  fs.mkdirSync(dir, { recursive: true });
  for (const [month, f] of files) {
    const keys = Object.keys(f.stories).sort();
    const stories = Object.fromEntries(keys.map((k) => [k, f.stories[k]]));
    const updated = keys.map((k) => f.stories[k].updatedAt).filter((x): x is string => !!x).sort().pop() ?? null;
    const out = { version: 1, month, updatedAt: updated, stories };
    const p = path.join(dir, `${month}.json`);
    if (!keys.length) { if (fs.existsSync(p)) fs.unlinkSync(p); continue; }
    // One story per line: diffs stay readable and merges stay local.
    const body = `{"version":1,"month":${JSON.stringify(month)},"updatedAt":${JSON.stringify(out.updatedAt)},"stories":{\n${keys.map((k) => `${JSON.stringify(k)}:${JSON.stringify(stories[k])}`).join(',\n')}\n}}\n`;
    if (!fs.existsSync(p) || fs.readFileSync(p, 'utf8') !== body) fs.writeFileSync(p, body);
  }
  for (const f of expired) fs.unlinkSync(path.join(dir, f));
}

if (process.argv[1] && /build-coverage\.ts$/.test(process.argv[1])) main();
