#!/usr/bin/env tsx
/**
 * latency-ledger.ts — build public/_metrics/latency.json (review item O-01).
 *
 * Reads only what the pipeline already commits:
 *   public/_hourly/triage-log.json   publication date + first sighting per URL
 *   public/_hourly/state.json        `alerted` (48 h) → Telegram alert time
 *   trackers/<slug>/data/events/*    which URLs became tracker events
 *   git history of those files       when that event was committed
 *   GitHub Actions deploy.yml runs   when the commit went live (GITHUB_TOKEN)
 * and merges the result into the previous ledger, so a stamp only visible for
 * 48 h (alerts) is kept for the whole 7-day window.
 *
 * Missing inputs degrade to nulls plus a line in `notes`, never to a fake zero.
 * Run daily by .github/workflows/metrics-daily.yml (git history must reach
 * back LOOKBACK_DAYS; the workflow fetches with --shallow-since).
 *
 * Usage: npx tsx scripts/metrics/latency-ledger.ts [--out public/_metrics/latency.json] [--now <iso>]
 */
import { existsSync, readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import {
  LATENCY_WINDOW_DAYS, firstLiveAt, inWindow, itemsFromTriage, keepItem, leadVsTier12, mergeItems, stageStats,
  type AlertedLike, type DeployRun, type LatencyFile, type LatencyItem, type TriageLike,
} from '../../src/lib/latency.js';
import { topicKeyOf, sameTopic } from '../hourly-light-scan.js';
import { normalizeUrl } from '../lib/event-lint.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
/** Event partitions and commits older than this cannot belong to an item in the window. */
const LOOKBACK_DAYS = LATENCY_WINDOW_DAYS + 3;

const readJson = <T>(path: string, fallback: T): T => {
  if (!existsSync(path)) return fallback;
  try { return JSON.parse(readFileSync(path, 'utf8')) as T; } catch { return fallback; }
};

const keyOf = (url: string) => normalizeUrl(url) ?? url;

/** normalized URL → the cited string and the event files that cite it. */
export function indexEventUrls(trackersDir: string, sinceDate: string): Map<string, { raw: string; files: string[] }> {
  const index = new Map<string, { raw: string; files: string[] }>();
  let slugs: string[] = [];
  try { slugs = readdirSync(trackersDir); } catch { return index; }
  for (const slug of slugs) {
    const dir = join(trackersDir, slug, 'data', 'events');
    if (!existsSync(dir)) continue;
    for (const f of readdirSync(dir)) {
      if (!f.endsWith('.json') || f.slice(0, 10) < sinceDate) continue;
      const rel = join('trackers', slug, 'data', 'events', f);
      const events = readJson<unknown>(join(dir, f), []);
      if (!Array.isArray(events)) continue;
      for (const ev of events) {
        const sources = (ev as { sources?: unknown })?.sources;
        if (!Array.isArray(sources)) continue;
        for (const s of sources) {
          const raw = typeof s === 'string' ? s : (s as { url?: unknown })?.url;
          if (typeof raw !== 'string' || !raw) continue;
          const k = keyOf(raw);
          const hit = index.get(k) ?? { raw, files: [] };
          if (!hit.files.includes(rel)) hit.files.push(rel);
          index.set(k, hit);
        }
      }
    }
  }
  return index;
}

/** Oldest commit since `since` that added `needle` to one of `files`; null if none or git cannot tell. */
function firstCommitCiting(needle: string, files: string[], since: string): string | null {
  const r = spawnSync('git', ['log', `--since=${since}`, '--format=%cI', `-S${needle}`, '--', ...files], {
    cwd: ROOT, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024,
  });
  if (r.status !== 0) return null;
  const lines = r.stdout.trim().split('\n').filter(Boolean);
  const last = lines[lines.length - 1];
  return last ? new Date(last).toISOString() : null;
}

async function fetchDeploys(notes: string[]): Promise<DeployRun[]> {
  const token = process.env.GITHUB_TOKEN;
  const repo = process.env.GITHUB_REPOSITORY;
  if (!token || !repo) {
    notes.push('liveAt unknown: GITHUB_TOKEN/GITHUB_REPOSITORY not set, deploy runs not read');
    return [];
  }
  try {
    const r = await fetch(`https://api.github.com/repos/${repo}/actions/workflows/deploy.yml/runs?status=success&per_page=100`, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json' },
      signal: AbortSignal.timeout(20_000),
    });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const body = (await r.json()) as { workflow_runs?: { run_started_at?: string; created_at: string; updated_at: string }[] };
    return (body.workflow_runs ?? []).map((w) => ({ startedAt: w.run_started_at ?? w.created_at, finishedAt: w.updated_at }));
  } catch (err) {
    notes.push(`liveAt unknown: deploy runs could not be read (${String(err)})`);
    return [];
  }
}

export async function buildLedger(opts: { now: Date; outPath: string; deploys?: DeployRun[] }): Promise<LatencyFile> {
  const { now, outPath } = opts;
  const notes: string[] = [];
  const triage = readJson<{ entries?: TriageLike[] }>(join(ROOT, 'public', '_hourly', 'triage-log.json'), {});
  const state = readJson<{ alerted?: AlertedLike[] }>(join(ROOT, 'public', '_hourly', 'state.json'), {});
  const previous = readJson<Partial<LatencyFile>>(outPath, {});
  if (!triage.entries?.length) notes.push('triage log empty or missing: no items detected');

  const current = itemsFromTriage(triage.entries ?? [], state.alerted ?? [], topicKeyOf, normalizeUrl);
  const merged = mergeItems(Array.isArray(previous.items) ? previous.items : [], current, keyOf);
  const items = [...merged.values()].filter((it) => inWindow(it, now));

  // committedAt: only URLs some recent event cites; one git call per such URL.
  const since = new Date(now.getTime() - LOOKBACK_DAYS * 86_400_000);
  const eventUrls = indexEventUrls(join(ROOT, 'trackers'), since.toISOString().slice(0, 10));
  let gitFailures = 0;
  for (const it of items) {
    if (it.committedAt) continue;
    const hit = eventUrls.get(keyOf(it.url));
    if (!hit) continue;
    const at = firstCommitCiting(hit.raw, hit.files, since.toISOString());
    if (at) it.committedAt = at;
    else gitFailures++;
  }
  if (gitFailures) notes.push(`${gitFailures} cited URL(s) with no commit found in the fetched history (shallow clone?)`);

  const deploys = opts.deploys ?? (await fetchDeploys(notes));
  for (const it of items) if (it.committedAt && !it.liveAt) it.liveAt = firstLiveAt(it.committedAt, deploys);

  if (!items.some((i) => i.alertedAt)) notes.push('no Telegram alert matched an item in the window');
  notes.push('alertedAt is inferred from state.json `alerted` (tracker + topic key + time) until the light scan stamps it on the triage entry');

  const count = (f: (i: LatencyItem) => unknown) => items.filter(f).length;
  return {
    version: 1,
    generatedAt: now.toISOString(),
    windowDays: LATENCY_WINDOW_DAYS,
    stages: stageStats(items),
    lead: leadVsTier12(items, topicKeyOf, sameTopic),
    counts: {
      items: items.length,
      datedItems: count((i) => i.publishedAt),
      alerted: count((i) => i.alertedAt),
      committed: count((i) => i.committedAt),
      live: count((i) => i.liveAt),
    },
    items: items.filter(keepItem).sort((a, b) => (a.firstSeenAt < b.firstSeenAt ? 1 : -1)),
    notes,
  };
}

async function main() {
  const args = process.argv.slice(2);
  const arg = (name: string) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
  const outPath = arg('--out') ?? join(ROOT, 'public', '_metrics', 'latency.json');
  const now = arg('--now') ? new Date(arg('--now') as string) : new Date();
  const ledger = await buildLedger({ now, outPath });
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, JSON.stringify(ledger, null, 1) + '\n', 'utf8');
  console.log(`[latency] ${ledger.counts.items} items in ${ledger.windowDays} d (dated ${ledger.counts.datedItems}, alerted ${ledger.counts.alerted}, committed ${ledger.counts.committed}, live ${ledger.counts.live}); kept ${ledger.items.length}`);
  for (const s of ledger.stages) console.log(`[latency]   ${s.label.padEnd(32)} n=${String(s.n).padStart(4)} p50=${s.p50Min ?? '—'} p90=${s.p90Min ?? '—'} min`);
  console.log(`[latency]   lead vs first tier 1–2: n=${ledger.lead.n} p50=${ledger.lead.p50Min ?? '—'} ahead=${ledger.lead.ahead}`);
  for (const n of ledger.notes) console.log(`[latency] note: ${n}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => { console.error('[latency] fatal:', err); process.exit(1); });
}
