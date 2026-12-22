#!/usr/bin/env tsx
/**
 * audience.ts — how many people does Watchboard reach? (review items AUD-03, O-02)
 *
 * The 2026-12 audience audit had to estimate readers from public scraps: no
 * file anywhere recorded a follower count, GitHub's traffic API forgets
 * everything after 14 days and nobody archived it, and `utmClicks` in
 * public/_social/history.json is a constant 0 that looks like data.
 *
 * Subcommands (all run daily by .github/workflows/metrics-daily.yml):
 *
 *   traffic   GitHub views/clones per day + referrers/paths snapshot, merged
 *             into public/_metrics/github-traffic.json so the 14-day window
 *             becomes a permanent series. Needs TRAFFIC_TOKEN: the traffic
 *             endpoints require push access, which the workflow GITHUB_TOKEN
 *             does not have (fine-grained PAT, "Administration: read").
 *             Missing → warning, file untouched.
 *   audience  one row per day in public/_metrics/audience.json: Telegram
 *             members (getChatMemberCount), Bluesky followers (public API),
 *             GitHub stars/forks/watchers, GitHub views (from the file above),
 *             /vote total, PostHog visitors and pageviews when a personal API
 *             key is configured. Each missing source is null with its reason
 *             in `sources`, never 0.
 *   utm       fills `utmClicks` in public/_social/history.json from PostHog
 *             pageviews by utm_campaign/utm_medium/path. Without
 *             POSTHOG_PERSONAL_API_KEY + POSTHOG_PROJECT_ID it changes nothing.
 *
 * Not measured (no API reachable from CI without new credentials): web-push
 * subscriptions (Cloudflare KV), Cloudflare Web Analytics, Feedly subscribers.
 */
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const METRICS = join(ROOT, 'public', '_metrics');
export const TRAFFIC_PATH = join(METRICS, 'github-traffic.json');
export const AUDIENCE_PATH = join(METRICS, 'audience.json');
const HISTORY_PATH = join(ROOT, 'public', '_social', 'history.json');
const BLUESKY_ACTOR = 'watchboard.bsky.social';
/** Referrer/path snapshots kept (one per day). */
const SNAPSHOT_DAYS = 90;
const MAX_AUDIENCE_ROWS = 1000;

// ── GitHub traffic ───────────────────────────────────────────────────────

export interface DayCount { date: string; count: number; uniques: number }
export interface TrafficFile {
  version: 1;
  updatedAt: string;
  views: DayCount[];
  clones: DayCount[];
  referrers: Record<string, { referrer: string; count: number; uniques: number }[]>;
  paths: Record<string, { path: string; count: number; uniques: number }[]>;
}

/**
 * Merge a 14-day API window into the archive. Days are keyed by date; the API
 * value replaces the archived one (today's count grows until the day closes,
 * and a closed day never changes), and days the API no longer returns are kept.
 */
export function mergeDays(archive: readonly DayCount[], fresh: readonly { timestamp: string; count: number; uniques: number }[]): DayCount[] {
  const byDate = new Map(archive.map((d) => [d.date, d]));
  for (const f of fresh) {
    const date = f.timestamp.slice(0, 10);
    byDate.set(date, { date, count: f.count, uniques: f.uniques });
  }
  return [...byDate.values()].sort((a, b) => (a.date < b.date ? -1 : 1));
}

function pruneSnapshots<T>(snaps: Record<string, T>, today: string): Record<string, T> {
  const cutoff = new Date(Date.parse(today) - SNAPSHOT_DAYS * 86_400_000).toISOString().slice(0, 10);
  return Object.fromEntries(Object.entries(snaps).filter(([d]) => d >= cutoff));
}

export function mergeTraffic(
  prev: TrafficFile | null,
  api: {
    views: { timestamp: string; count: number; uniques: number }[];
    clones: { timestamp: string; count: number; uniques: number }[];
    referrers: { referrer: string; count: number; uniques: number }[];
    paths: { path: string; count: number; uniques: number }[];
  },
  now: Date,
): TrafficFile {
  const today = now.toISOString().slice(0, 10);
  return {
    version: 1,
    updatedAt: now.toISOString(),
    views: mergeDays(prev?.views ?? [], api.views),
    clones: mergeDays(prev?.clones ?? [], api.clones),
    referrers: pruneSnapshots({ ...(prev?.referrers ?? {}), [today]: api.referrers }, today),
    paths: pruneSnapshots({ ...(prev?.paths ?? {}), [today]: api.paths.map(({ path, count, uniques }) => ({ path, count, uniques })).slice(0, 10) }, today),
  };
}

// ── Audience series ──────────────────────────────────────────────────────

export interface AudienceRow {
  date: string;
  telegramMembers: number | null;
  blueskyFollowers: number | null;
  githubStars: number | null;
  githubForks: number | null;
  githubWatchers: number | null;
  /** GitHub repo views that day (from github-traffic.json). */
  githubViews: number | null;
  githubViewUniques: number | null;
  /** PostHog distinct persons with a $pageview that day. */
  visitors: number | null;
  pageviews: number | null;
  trackerVotes: number | null;
}

export interface AudienceFile {
  version: 1;
  updatedAt: string;
  /** Latest value of each count, and sums over the archived days where a sum makes sense. */
  totals: {
    telegramMembers: number | null;
    blueskyFollowers: number | null;
    githubStars: number | null;
    githubViews: number | null;
    githubViewsDays: number;
    visitors7d: number | null;
    pageviews7d: number | null;
    trackerVotes: number | null;
  };
  /** Per source: "ok" or why it is null today. */
  sources: Record<string, string>;
  notMeasured: string[];
  /** Cumulative GitHub stars by the day each was given, from today's stargazers (someone who left is not in it). */
  starHistory?: { date: string; total: number }[];
  series: AudienceRow[];
}

export const NOT_MEASURED = [
  'web-push subscriptions (Cloudflare KV — needs a Cloudflare API token in CI)',
  'Cloudflare Web Analytics (needs a Cloudflare API token in CI)',
  'RSS subscribers (no reader exposes counts; Feedly showed 0 in the 2026-12 audit)',
];

/** Upsert today's row, keeping earlier rows; a null never overwrites a value measured earlier the same day. */
export function upsertRow(series: readonly AudienceRow[], row: AudienceRow): AudienceRow[] {
  const prev = series.find((r) => r.date === row.date);
  const merged: AudienceRow = prev
    ? (Object.fromEntries(Object.entries(row).map(([k, v]) => [k, v ?? (prev as unknown as Record<string, unknown>)[k] ?? null])) as unknown as AudienceRow)
    : row;
  return [...series.filter((r) => r.date !== row.date), merged]
    .sort((a, b) => (a.date < b.date ? -1 : 1))
    .slice(-MAX_AUDIENCE_ROWS);
}

/** Star dates → running total per day that gained one. */
export function starTotals(starredAt: readonly string[]): { date: string; total: number }[] {
  const byDay = new Map<string, number>();
  for (const d of starredAt.map((x) => x.slice(0, 10)).sort()) byDay.set(d, (byDay.get(d) ?? 0) + 1);
  let total = 0;
  return [...byDay].map(([date, n]) => ({ date, total: (total += n) }));
}

/** Days of PostHog history re-read each run: whole days only, so any of them can be re-read safely. */
export const POSTHOG_WINDOW_DAYS = 60;

/**
 * The daily visitors query, over closed UTC days only: from 00:00 of the first
 * day to 00:00 of today. It used `now() - INTERVAL 14 DAY`, so the oldest day
 * of the window came back without its first hours and overwrote the full count
 * (2026-12-04 went from 43 to 13 visitors as it left the window), and today's
 * half-day was charted as a fall. The explicit LIMIT matters too: PostHog
 * returns 100 rows when a query names none.
 */
export function dailyVisitorsQuery(now: Date, days = POSTHOG_WINDOW_DAYS): string {
  const end = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const lit = (ms: number) => `toDateTime('${new Date(ms).toISOString().slice(0, 19).replace('T', ' ')}')`;
  return `SELECT toString(toDate(timestamp)) AS day, count(DISTINCT person_id) AS visitors, count() AS pageviews FROM events WHERE event = '$pageview' AND timestamp >= ${lit(end - days * 86_400_000)} AND timestamp < ${lit(end)} GROUP BY day ORDER BY day LIMIT 1000`;
}

/** Write closed-day counts. A closed day never goes down: PostHog forgetting events is not fewer visitors. */
export function applyClosedDays(series: AudienceRow[], field: 'visitors' | 'pageviews', byDate: Map<string, number>, today: string): AudienceRow[] {
  const known = new Map(series.map((r) => [r.date, r[field]]));
  const closed = new Map([...byDate].filter(([d]) => d < today).map(([d, v]) => [d, Math.max(v, known.get(d) ?? 0)]));
  return applyDaily(series, field, closed).map((r) => (r.date >= today ? { ...r, [field]: null } : r));
}

/** Apply daily views/visitors measured by date (traffic archive, PostHog) to every row they cover. */
export function applyDaily(series: AudienceRow[], field: 'githubViews' | 'githubViewUniques' | 'visitors' | 'pageviews', byDate: Map<string, number>): AudienceRow[] {
  const dates = new Set(series.map((r) => r.date));
  const out = series.map((r) => (byDate.has(r.date) ? { ...r, [field]: byDate.get(r.date) as number } : r));
  for (const [date, v] of byDate) {
    if (dates.has(date)) continue;
    out.push({ ...emptyRow(date), [field]: v });
  }
  return out.sort((a, b) => (a.date < b.date ? -1 : 1)).slice(-MAX_AUDIENCE_ROWS);
}

export function emptyRow(date: string): AudienceRow {
  return {
    date, telegramMembers: null, blueskyFollowers: null, githubStars: null, githubForks: null, githubWatchers: null,
    githubViews: null, githubViewUniques: null, visitors: null, pageviews: null, trackerVotes: null,
  };
}

export function computeTotals(series: readonly AudienceRow[], now: Date): AudienceFile['totals'] {
  const lastOf = (k: keyof AudienceRow) => {
    for (let i = series.length - 1; i >= 0; i--) { const v = series[i][k]; if (typeof v === 'number') return v; }
    return null;
  };
  const views = series.filter((r) => typeof r.githubViews === 'number');
  const weekAgo = new Date(now.getTime() - 7 * 86_400_000).toISOString().slice(0, 10);
  const today = now.toISOString().slice(0, 10);
  // The last seven closed days; today is still being counted.
  const lastWeek = series.filter((r) => r.date >= weekAgo && r.date < today);
  const sum = (rows: readonly AudienceRow[], k: 'visitors' | 'pageviews') =>
    rows.some((r) => typeof r[k] === 'number') ? rows.reduce((a, r) => a + (r[k] ?? 0), 0) : null;
  return {
    telegramMembers: lastOf('telegramMembers'),
    blueskyFollowers: lastOf('blueskyFollowers'),
    githubStars: lastOf('githubStars'),
    githubViews: views.length ? views.reduce((a, r) => a + (r.githubViews ?? 0), 0) : null,
    githubViewsDays: views.length,
    visitors7d: sum(lastWeek, 'visitors'),
    pageviews7d: sum(lastWeek, 'pageviews'),
    trackerVotes: lastOf('trackerVotes'),
  };
}

// ── UTM attribution ──────────────────────────────────────────────────────

export interface UtmRow { source: string | null; medium: string | null; campaign: string | null; path: string | null; count: number }
export interface HistoryLike { date: string; tracker: string; type: string; utmClicks?: number; [k: string]: unknown }

const LOCALES = new Set(['es', 'fr', 'pt', 'en']);

/** First path segment that is a tracker slug: "/es/iran-conflict/events/x" → "iran-conflict". */
export function trackerFromPath(path: string | null): string | null {
  const segs = (path ?? '').split('/').filter(Boolean);
  if (segs.length && LOCALES.has(segs[0])) segs.shift();
  return segs[0] ?? null;
}

/**
 * Clicks per history entry. Links carry utm_campaign=<queue date>,
 * utm_medium=<post type> and point at the tracker, so (date, type, tracker)
 * identifies a post up to its language versions; clicks on a shared key are
 * split evenly across the entries that share it. utm_source is ignored:
 * Bluesky links say `x` (notificaciones.md §7).
 */
export function attributeClicks(history: readonly HistoryLike[], rows: readonly UtmRow[]): number[] {
  const clicks = new Map<string, number>();
  for (const r of rows) {
    const tracker = trackerFromPath(r.path);
    if (!r.campaign || !r.medium || !tracker) continue;
    const key = `${r.campaign}|${r.medium}|${tracker}`;
    clicks.set(key, (clicks.get(key) ?? 0) + r.count);
  }
  const share = new Map<string, number>();
  for (const h of history) { const k = `${h.date}|${h.type}|${h.tracker}`; share.set(k, (share.get(k) ?? 0) + 1); }
  return history.map((h) => {
    const k = `${h.date}|${h.type}|${h.tracker}`;
    const total = clicks.get(k) ?? 0;
    return Math.round(total / (share.get(k) ?? 1));
  });
}

// ── I/O ──────────────────────────────────────────────────────────────────

const readJson = <T>(path: string, fallback: T): T => {
  if (!existsSync(path)) return fallback;
  try { return JSON.parse(readFileSync(path, 'utf8')) as T; } catch { return fallback; }
};
const writeJson = (path: string, v: unknown) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, JSON.stringify(v, null, 2) + '\n', 'utf8'); };

/**
 * Run `fn`, and once more after `delayMs` if it throws. getChatMemberCount
 * failed with "fetch failed" on 2026-12-19 and left the day's telegramMembers
 * null; one retry covers a network blip, a second failure is reported.
 */
export async function withOneRetry<T>(fn: () => Promise<T>, delayMs = 5_000, sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    console.log(`[audience] retrying once after: ${String(err).slice(0, 120)}`);
    await sleep(delayMs);
    return fn();
  }
}

async function getJson<T>(url: string, headers: Record<string, string> = {}, init: RequestInit = {}): Promise<T> {
  const r = await fetch(url, { ...init, headers: { Accept: 'application/json', ...headers }, signal: AbortSignal.timeout(20_000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return (await r.json()) as T;
}

const repo = () => process.env.GITHUB_REPOSITORY ?? 'ArtemioPadilla/watchboard';
const ghHeaders = (token: string) => ({ Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json' });

async function trafficCmd() {
  const token = process.env.TRAFFIC_TOKEN;
  if (!token) {
    console.log('::warning::audience traffic: TRAFFIC_TOKEN is not set — GitHub traffic (14-day window) is NOT being archived. Add a fine-grained PAT with "Administration: read" on this repo as the TRAFFIC_TOKEN secret.');
    return;
  }
  const base = `https://api.github.com/repos/${repo()}/traffic`;
  const h = ghHeaders(token);
  const [views, clones, referrers, paths] = await Promise.all([
    getJson<{ views: { timestamp: string; count: number; uniques: number }[] }>(`${base}/views`, h),
    getJson<{ clones: { timestamp: string; count: number; uniques: number }[] }>(`${base}/clones`, h),
    getJson<{ referrer: string; count: number; uniques: number }[]>(`${base}/popular/referrers`, h),
    getJson<{ path: string; count: number; uniques: number }[]>(`${base}/popular/paths`, h),
  ]);
  const merged = mergeTraffic(readJson<TrafficFile | null>(TRAFFIC_PATH, null), { views: views.views, clones: clones.clones, referrers, paths }, new Date());
  writeJson(TRAFFIC_PATH, merged);
  console.log(`[audience] github-traffic.json: ${merged.views.length} days of views archived (${merged.views[0]?.date} → ${merged.views.at(-1)?.date})`);
}

async function posthogQuery(sql: string): Promise<unknown[][] | null> {
  const key = process.env.POSTHOG_PERSONAL_API_KEY;
  const project = process.env.POSTHOG_PROJECT_ID;
  if (!key || !project) return null;
  const host = (process.env.POSTHOG_API_HOST || 'https://us.posthog.com').replace(/\/$/, '');
  const body = await getJson<{ results?: unknown[][] }>(
    `${host}/api/projects/${encodeURIComponent(project)}/query/`,
    { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    { method: 'POST', body: JSON.stringify({ query: { kind: 'HogQLQuery', query: sql } }) },
  );
  return body.results ?? [];
}

async function audienceCmd() {
  const now = new Date();
  const today = now.toISOString().slice(0, 10);
  const row = emptyRow(today);
  const sources: Record<string, string> = {};
  const attempt = async (name: string, fn: () => Promise<void>) => {
    try { await fn(); sources[name] ??= 'ok'; } catch (err) { sources[name] = `error: ${String(err).slice(0, 120)}`; console.log(`::warning::audience ${name}: ${String(err)}`); }
  };

  await attempt('telegram', async () => {
    const t = process.env.TELEGRAM_BOT_TOKEN; const chat = process.env.TELEGRAM_CHANNEL_ID;
    if (!t || !chat) { sources.telegram = 'missing secret TELEGRAM_BOT_TOKEN/TELEGRAM_CHANNEL_ID'; return; }
    // Read-only: getChatMemberCount posts nothing to the channel.
    const count = await withOneRetry(async () => {
      const r = await getJson<{ ok: boolean; result?: number; description?: string }>(`https://api.telegram.org/bot${t}/getChatMemberCount?chat_id=${encodeURIComponent(chat)}`);
      if (!r.ok || typeof r.result !== 'number') throw new Error(r.description ?? 'no result');
      return r.result;
    });
    row.telegramMembers = count;
  });
  await attempt('bluesky', async () => {
    const p = await getJson<{ followersCount?: number }>(`https://public.api.bsky.app/xrpc/app.bsky.actor.getProfile?actor=${BLUESKY_ACTOR}`);
    if (typeof p.followersCount !== 'number') throw new Error('no followersCount');
    row.blueskyFollowers = p.followersCount;
  });
  await attempt('github', async () => {
    const token = process.env.GITHUB_TOKEN;
    const r = await getJson<{ stargazers_count: number; forks_count: number; subscribers_count?: number }>(
      `https://api.github.com/repos/${repo()}`, token ? ghHeaders(token) : { Accept: 'application/vnd.github+json' });
    row.githubStars = r.stargazers_count; row.githubForks = r.forks_count; row.githubWatchers = r.subscribers_count ?? null;
  });
  let starHistory: AudienceFile['starHistory'];
  await attempt('githubStarHistory', async () => {
    const token = process.env.GITHUB_TOKEN;
    const dates: string[] = [];
    for (let page = 1; page <= 20; page++) {
      const batch = await getJson<{ starred_at?: string }[]>(`https://api.github.com/repos/${repo()}/stargazers?per_page=100&page=${page}`,
        { ...(token ? ghHeaders(token) : {}), Accept: 'application/vnd.github.star+json' });
      dates.push(...batch.map((b) => b.starred_at).filter((x): x is string => typeof x === 'string'));
      if (batch.length < 100) break;
    }
    starHistory = starTotals(dates);
  });
  const tally = readJson<{ totalVotes?: number } | null>(join(ROOT, 'public', '_tracker-votes', 'tally.json'), null);
  row.trackerVotes = typeof tally?.totalVotes === 'number' ? tally.totalVotes : null;
  sources.votes = row.trackerVotes == null ? 'public/_tracker-votes/tally.json missing' : 'ok';

  const prev = readJson<AudienceFile | null>(AUDIENCE_PATH, null);
  starHistory ??= prev?.starHistory;
  let series = upsertRow(prev?.series ?? [], row);

  const traffic = readJson<TrafficFile | null>(TRAFFIC_PATH, null);
  if (traffic?.views?.length) {
    series = applyDaily(series, 'githubViews', new Map(traffic.views.map((d) => [d.date, d.count])));
    series = applyDaily(series, 'githubViewUniques', new Map(traffic.views.map((d) => [d.date, d.uniques])));
    sources.githubTraffic = 'ok';
  } else {
    sources.githubTraffic = 'no github-traffic.json yet (TRAFFIC_TOKEN secret missing?)';
  }

  await attempt('posthog', async () => {
    const rows = await posthogQuery(dailyVisitorsQuery(now));
    if (rows == null) { sources.posthog = 'missing secret POSTHOG_PERSONAL_API_KEY / variable POSTHOG_PROJECT_ID'; return; }
    series = applyClosedDays(series, 'visitors', new Map(rows.map((r) => [String(r[0]), Number(r[1])])), today);
    series = applyClosedDays(series, 'pageviews', new Map(rows.map((r) => [String(r[0]), Number(r[2])])), today);
  });

  const file: AudienceFile = { version: 1, updatedAt: now.toISOString(), totals: computeTotals(series, now), sources, notMeasured: NOT_MEASURED, starHistory, series };
  writeJson(AUDIENCE_PATH, file);
  console.log(`[audience] audience.json: ${series.length} day(s); today ${JSON.stringify(series.find((r) => r.date === today))}`);
  for (const [k, v] of Object.entries(sources)) if (v !== 'ok') console.log(`::warning::audience ${k}: ${v}`);
}

async function utmCmd() {
  const rows = await posthogQuery(
    "SELECT properties.utm_source, properties.utm_medium, properties.utm_campaign, properties.$pathname, count() FROM events WHERE event = '$pageview' AND properties.utm_campaign IS NOT NULL AND timestamp >= now() - INTERVAL 90 DAY GROUP BY 1, 2, 3, 4 LIMIT 10000",
  );
  if (rows == null) {
    console.log('::warning::audience utm: POSTHOG_PERSONAL_API_KEY / POSTHOG_PROJECT_ID not set — utmClicks in public/_social/history.json stays 0 and is NOT a measurement');
    return;
  }
  const history = readJson<HistoryLike[]>(HISTORY_PATH, []);
  if (!Array.isArray(history) || history.length === 0) return;
  const utm: UtmRow[] = rows.map((r) => ({
    source: r[0] == null ? null : String(r[0]), medium: r[1] == null ? null : String(r[1]),
    campaign: r[2] == null ? null : String(r[2]), path: r[3] == null ? null : String(r[3]), count: Number(r[4]) || 0,
  }));
  const clicks = attributeClicks(history, utm);
  let changed = 0;
  // The query covers 90 days: entries as old as its first, partial day keep what they had.
  const cutoff = new Date(Date.now() - 90 * 86_400_000).toISOString().slice(0, 10);
  const next = history.map((h, i) => {
    if (h.date <= cutoff || h.utmClicks === clicks[i]) return h;
    changed++;
    return { ...h, utmClicks: clicks[i] };
  });
  if (changed) writeJson(HISTORY_PATH, next);
  console.log(`[audience] utm: ${utm.length} PostHog rows, ${changed} history entr${changed === 1 ? 'y' : 'ies'} updated`);
}

async function main() {
  const cmd = process.argv[2];
  if (cmd === 'traffic') return trafficCmd();
  if (cmd === 'audience') return audienceCmd();
  if (cmd === 'utm') return utmCmd();
  console.error('usage: audience.ts traffic|audience|utm');
  process.exit(2);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => { console.error('[audience] fatal:', err); process.exit(1); });
}
