#!/usr/bin/env tsx
/**
 * traffic.ts — where website visitors come from and what they do, from
 * PostHog, into public/_metrics/traffic.json (read by the Traffic panel on
 * /metrics/). audience.ts only counts visitors and pageviews per day; the
 * owner asked (2026-12-18) where the ~60 daily visits come from.
 *
 * Subcommands (.github/workflows/metrics-daily.yml):
 *   collect  run the HogQL queries for the last 7 and 30 whole UTC days and
 *            write the file. Needs POSTHOG_PERSONAL_API_KEY + POSTHOG_PROJECT_ID
 *            (POSTHOG_API_HOST optional), the same as audience.ts. Without them
 *            it writes a file with status "not-measured" and a warning — no
 *            numbers, never zeros — and exits 0. With them, a failed sessions
 *            query keeps yesterday's file and exits 1 (the workflow's final
 *            gate turns red); a failed optional query (events, clicks, first
 *            seen, sessionless) is a warning and a reason in `sources`.
 *   summary  print 2–3 lines on the last 7 days for the Monday note in the
 *            PRIVATE ops chat (the workflow appends them to the social summary).
 *
 * Pure logic, queries included, lives in traffic-core.ts.
 */
import { existsSync, readFileSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  windowsFor, buildProbeQuery, buildSessionsQuery, buildFirstSeenQuery, buildSessionlessQuery, buildEventsQuery,
  buildClicksQuery, parseSessionRows, parseFirstSeen, aggregateWindow, parseEventCounts, outboundByDomain,
  summarizeGithubTraffic, propertiesUsed, weeklyTrafficLines, BASE_NOT_MEASURED, BOT_RULE, MAX_SESSION_ROWS,
  type EntryMode, type TrafficFile, type Windows, type FirstSeen,
} from './traffic-core';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const TRAFFIC_JSON = join(ROOT, 'public', '_metrics', 'traffic.json');
const GITHUB_TRAFFIC = join(ROOT, 'public', '_metrics', 'github-traffic.json');

export type QueryFn = (sql: string) => Promise<unknown[][]>;

const readJson = <T>(path: string, fallback: T): T => {
  if (!existsSync(path)) return fallback;
  try { return JSON.parse(readFileSync(path, 'utf8')) as T; } catch { return fallback; }
};

export function loadTrackerSlugs(root = ROOT): Set<string> {
  const dir = join(root, 'trackers');
  if (!existsSync(dir)) return new Set();
  return new Set(readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory() && existsSync(join(dir, d.name, 'tracker.json'))).map((d) => d.name));
}

/** PostHog's query API, or null when the credentials are not configured. */
export function posthogFromEnv(env: NodeJS.ProcessEnv = process.env): QueryFn | null {
  const key = env.POSTHOG_PERSONAL_API_KEY;
  const project = env.POSTHOG_PROJECT_ID;
  if (!key || !project) return null;
  const host = (env.POSTHOG_API_HOST || 'https://us.posthog.com').replace(/\/$/, '');
  return async (sql) => {
    const r = await fetch(`${host}/api/projects/${encodeURIComponent(project)}/query/`, {
      method: 'POST',
      headers: { Accept: 'application/json', Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: { kind: 'HogQLQuery', query: sql } }),
      signal: AbortSignal.timeout(60_000),
    });
    if (!r.ok) {
      const text = (await r.text().catch(() => '')).slice(0, 200);
      throw new Error(`HTTP ${r.status}${text ? `: ${text}` : ''}`);
    }
    const body = (await r.json()) as { results?: unknown[][] };
    return body.results ?? [];
  };
}

const MISSING = 'missing secret POSTHOG_PERSONAL_API_KEY / variable POSTHOG_PROJECT_ID';

function shell(now: Date, w: Windows): Omit<TrafficFile, 'status' | 'site' | 'events' | 'outboundClicks' | 'entryMode' | 'propertiesUsed' | 'truncated'> {
  const day = (v: string) => v.slice(0, 10);
  return {
    version: 1,
    generatedAt: now.toISOString(),
    windows: { '7d': { start: day(w.start7), end: day(w.end) }, '30d': { start: day(w.start30), end: day(w.end) } },
    timezoneNote: 'Windows are whole UTC days, end exclusive. HogQL reads the bounds in the PostHog project timezone (UTC unless changed). A session counts in the window its first pageview falls in.',
    botRule: BOT_RULE,
    githubRepo: summarizeGithubTraffic(readJson(GITHUB_TRAFFIC, null)),
    sources: {},
    notMeasured: [...BASE_NOT_MEASURED],
    reason: undefined,
  };
}

/**
 * Build the file. Returns null when the sessions query failed with the
 * credentials present: the caller keeps yesterday's file and fails the step.
 */
export async function buildTrafficFile(opts: { query: QueryFn | null; now?: Date; trackerSlugs?: ReadonlySet<string> }): Promise<{ file: TrafficFile | null; error?: string }> {
  const now = opts.now ?? new Date();
  const w = windowsFor(now);
  const base = shell(now, w);
  if (!opts.query) {
    return {
      file: {
        ...base, status: 'not-measured', reason: MISSING, site: null, events: null, outboundClicks: null,
        entryMode: null, propertiesUsed: [], truncated: false, sources: { posthog: MISSING },
      },
    };
  }
  const q = opts.query;
  const sources: Record<string, string> = {};
  const optional = async <T>(name: string, fn: () => Promise<T>): Promise<T | null> => {
    try { const v = await fn(); sources[name] = 'ok'; return v; } catch (err) { sources[name] = `error: ${String(err).slice(0, 160)}`; return null; }
  };

  // Probe: are PostHog's session entry fields available in this project?
  let mode: EntryMode = 'session';
  try { await q(buildProbeQuery(w)); sources.probe = 'ok: session.$entry_* fields available'; } catch (err) {
    mode = 'event';
    sources.probe = `session.$entry_* not available (${String(err).slice(0, 120)}); entry read from the first $pageview`;
  }

  let rows: unknown[][];
  try {
    rows = await q(buildSessionsQuery(w, mode));
    sources.sessions = 'ok';
  } catch (err) {
    if (mode === 'session') {
      // The probe passed but the full query did not: one more try without the session join.
      try { mode = 'event'; rows = await q(buildSessionsQuery(w, mode)); sources.sessions = `ok (event mode after session mode failed: ${String(err).slice(0, 100)})`; } catch (err2) {
        return { file: null, error: String(err2) };
      }
    } else {
      return { file: null, error: String(err) };
    }
  }

  const sessions = parseSessionRows(rows);
  const firstSeen = await optional('firstSeen', async () => parseFirstSeen(await q(buildFirstSeenQuery(w))));
  const sessionless = await optional('sessionless', async () => { const r = await q(buildSessionlessQuery(w)); return { d7: Number(r[0]?.[0]) || 0, d30: Number(r[0]?.[1]) || 0 }; });
  const events = await optional('events', async () => parseEventCounts(await q(buildEventsQuery(w))));
  const outbound = await optional('outboundClicks', async () => outboundByDomain(await q(buildClicksQuery(w))));
  const slugs = opts.trackerSlugs ?? loadTrackerSlugs();

  const site = {
    '7d': aggregateWindow(sessions, { trackerSlugs: slugs, firstSeen: firstSeen as Map<string, FirstSeen> | null, window: '7d', pageviewsWithoutSession: sessionless?.d7 ?? null }),
    '30d': aggregateWindow(sessions, { trackerSlugs: slugs, firstSeen: firstSeen as Map<string, FirstSeen> | null, window: '30d', pageviewsWithoutSession: sessionless?.d30 ?? null }),
  };

  const notMeasured = [...base.notMeasured];
  if (!site['30d'].countries) notMeasured.push('country — no session carries $geoip_country_code (GeoIP enrichment off or stripped)');
  if (!firstSeen) notMeasured.push(`new vs returning visitors — first-seen query failed (${sources.firstSeen})`);
  if (!events) notMeasured.push(`custom event counts — events query failed (${sources.events})`);
  if (!outbound) notMeasured.push(`outbound link clicks — autocapture query failed (${sources.outboundClicks})`);

  return {
    file: {
      ...base,
      status: 'ok',
      reason: undefined,
      entryMode: mode,
      propertiesUsed: propertiesUsed(mode),
      truncated: rows.length >= MAX_SESSION_ROWS,
      site,
      events,
      outboundClicks: outbound,
      sources,
      notMeasured,
    },
  };
}

function write(path: string, v: unknown) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(v) + '\n', 'utf8');
}

async function collectCmd(): Promise<number> {
  const query = posthogFromEnv();
  if (!query) console.log(`::warning::traffic: ${MISSING} — traffic.json says "not measured" (no numbers)`);
  const { file, error } = await buildTrafficFile({ query });
  if (!file) {
    console.log(`::error::traffic: the PostHog sessions query failed — yesterday's traffic.json is kept: ${error}`);
    return 1;
  }
  write(TRAFFIC_JSON, file);
  for (const [k, v] of Object.entries(file.sources)) if (!v.startsWith('ok')) console.log(`::warning::traffic ${k}: ${v}`);
  if (file.site) {
    const w = file.site['7d'];
    console.log(`[traffic] entry mode ${file.entryMode}; 7d: ${w.sessions} sessions, ${w.visitors} visitors, ${w.depth.meanPages} pages/session; ${w.bots.sessionsExcluded} bot sessions excluded`);
    for (const l of weeklyTrafficLines(file)) console.log(`[traffic] ${l}`);
  }
  if (file.truncated) console.log(`::warning::traffic: ${MAX_SESSION_ROWS} sessions fetched — the 30-day numbers are truncated`);
  return 0;
}

function summaryCmd() {
  const file = readJson<TrafficFile | null>(TRAFFIC_JSON, null);
  process.stdout.write(weeklyTrafficLines(file).join('\n') + '\n');
}

async function main() {
  const cmd = process.argv[2];
  if (cmd === 'collect') { process.exitCode = await collectCmd(); return; }
  if (cmd === 'summary') return summaryCmd();
  console.error('usage: traffic.ts collect|summary');
  process.exit(2);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => { console.error('[traffic] fatal:', err); process.exit(1); });
}
