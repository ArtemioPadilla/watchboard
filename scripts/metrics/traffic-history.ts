#!/usr/bin/env tsx
/**
 * traffic-history.ts — the site's visits per day and channel, since PostHog
 * has data, into public/_metrics/traffic-history.json (the history chart on
 * /metrics/). Only closed UTC days are written, and a closed day never goes
 * down (rules in traffic-history-core.ts).
 *
 *   collect [--rebuild] [--profile]
 *
 * The first run reads everything PostHog holds; later runs re-read the last
 * two weeks. `--profile` (always on for a rebuild) prints aggregate behaviour
 * per channel to the log. Without the PostHog credentials it warns, writes
 * nothing and exits 0; a failed query keeps the file and exits 1.
 */
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { posthogFromEnv, type QueryFn } from './traffic';
import {
  MAX_ROWS, chunks, firstDayQuery, mergeDays, parseVisits, profile, rangeToRead, sessionsQuery, toDays,
  type HistoryDay, type TrafficHistoryFile, type Visit,
} from './traffic-history-core';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const HISTORY_JSON = join(ROOT, 'public', '_metrics', 'traffic-history.json');

const NOTES = [
  'A visit is a PostHog session with at least one pageview, counted on the UTC day of its first pageview.',
  'Only closed days are listed; a day before firstDay was not measured.',
  'Declared bots are excluded by the same rule as traffic.json.',
  'Visitors with Do Not Track on or an ad blocker send nothing, so every number is a lower bound.',
];

export async function buildHistory(opts: { query: QueryFn; prev: TrafficHistoryFile | null; now: Date; rebuild?: boolean }): Promise<{ file: TrafficHistoryFile; visits: Visit[]; kept: string[]; read: string }> {
  const { query, prev, now } = opts;
  const first = (await query(firstDayQuery))[0];
  const oldest = String(first?.[0] ?? '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(oldest) || !(Number(first?.[1]) > 0)) throw new Error('PostHog returned no pageviews at all');
  const range = rangeToRead(prev, oldest, now, opts.rebuild ?? false);
  const visits: Visit[] = [];
  const fresh: HistoryDay[] = [];
  for (const c of chunks(range.from, range.to)) {
    const rows = await query(sessionsQuery(c));
    if (rows.length >= MAX_ROWS) throw new Error(`${c.from}..${c.to}: ${rows.length} sessions hit the row cap; the days would be cut short`);
    const v = parseVisits(rows, c);
    visits.push(...v);
    fresh.push(...toDays(v, c));
  }
  const { days, kept } = mergeDays(prev?.days ?? [], fresh);
  const firstDay = prev && prev.firstDay < oldest ? prev.firstDay : oldest;
  return { file: { version: 1, updatedAt: now.toISOString(), firstDay, days, notes: NOTES }, visits, kept, read: `${range.from}..${range.to}` };
}

function readPrev(): TrafficHistoryFile | null {
  if (!existsSync(HISTORY_JSON)) return null;
  // A file that exists but does not parse must fail: starting over would lose days PostHog no longer has.
  const f = JSON.parse(readFileSync(HISTORY_JSON, 'utf8')) as TrafficHistoryFile;
  if (f.version !== 1 || !Array.isArray(f.days)) throw new Error('traffic-history.json has an unknown shape');
  return f;
}

/** One day per line: the file is committed daily, and a diff should show the days that moved. */
export function serialize(f: TrafficHistoryFile): string {
  const { days, ...head } = f;
  const open = JSON.stringify(head, null, 1).replace(/\n\}$/, '');
  return `${open},\n "days": [\n${days.map((d) => `  ${JSON.stringify(d)}`).join(',\n')}\n ]\n}\n`;
}

async function main() {
  const [cmd, ...args] = process.argv.slice(2);
  if (cmd !== 'collect') { console.error('usage: traffic-history.ts collect [--rebuild] [--profile]'); process.exit(2); }
  const query = posthogFromEnv();
  if (!query) { console.log('::warning::traffic-history: missing secret POSTHOG_PERSONAL_API_KEY / variable POSTHOG_PROJECT_ID — nothing written'); return; }
  const prev = readPrev();
  const rebuild = args.includes('--rebuild') || !prev;
  const { file, visits, kept, read } = await buildHistory({ query, prev, now: new Date(), rebuild });
  mkdirSync(dirname(HISTORY_JSON), { recursive: true });
  writeFileSync(HISTORY_JSON, serialize(file), 'utf8');
  const last = file.days[file.days.length - 1];
  console.log(`[traffic-history] read ${read}: ${visits.length} visits; file ${file.days.length} days from ${file.firstDay}; last ${JSON.stringify(last)}`);
  if (kept.length) console.log(`::warning::traffic-history: PostHog now returns fewer visits for ${kept.length} closed day(s), archive kept: ${kept.slice(0, 10).join(', ')}`);
  if (rebuild || args.includes('--profile')) console.log(profile(visits).join('\n'));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => { console.log(`::error::traffic-history: ${String(err)} — the file was left as it was`); process.exit(1); });
}
