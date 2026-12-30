/**
 * triage-log-view.ts — a compact copy of the triage log for /breaking-news-audit/.
 *
 * The main log keeps two ISO weeks and, pretty-printed, was about 21 MB on
 * 2026-12-27. The audit page only shows the time, the decision, the score,
 * the scan, the headline, the link, the source and the topic. This writes
 * that projection, compact, next to the log the deploy already pulled: the
 * last DAYS_FIRST days for the page to open with (all two weeks were 4 MB on
 * a phone, 2026-12-30), and one file per older day, which the page asks for
 * one at a time, before the weekly ones.
 * The full log stays for the RSS feed and the scan scripts.
 *
 *   npx tsx scripts/ci/triage-log-view.ts [hourlyDir]
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

interface Entry {
  timestamp?: string;
  decision?: string;
  reason?: string;
  confidence?: number;
  scanType?: string;
  candidate?: { title?: string; url?: string; source?: string; feedOrigin?: string; sourceTier?: number; matchedTracker?: string };
}

interface Log { version?: number; lastPruned?: string; weeks?: string[]; entries?: Entry[] }

/** Days the page opens with, the last one with entries included. */
export const DAYS_FIRST = 2;
const dayOf = (e: Entry): string => (e.timestamp ?? '').slice(0, 10);

/** The view the page opens with, and the older days of the same log, newest first. */
export function splitView(view: Log): { first: Log; days: Map<string, Log> } {
  const entries = view.entries ?? [];
  const all = [...new Set(entries.map(dayOf))].filter(Boolean).sort().reverse();
  const older = all.slice(DAYS_FIRST);
  const days = new Map(older.map((d) => [d, { version: 1, entries: entries.filter((e) => dayOf(e) === d) }]));
  return { first: { ...view, weeks: [...older, ...[...(view.weeks ?? [])].sort().reverse()], entries: entries.filter((e) => !older.includes(dayOf(e))) }, days };
}

export function viewOf(log: Log): Log {
  return {
    version: 1,
    lastPruned: log.lastPruned ?? '',
    weeks: log.weeks ?? [],
    entries: (log.entries ?? []).map((e) => ({
      timestamp: e.timestamp,
      decision: e.decision,
      reason: e.reason,
      confidence: e.confidence,
      scanType: e.scanType,
      candidate: {
        title: e.candidate?.title,
        url: e.candidate?.url,
        source: e.candidate?.source,
        feedOrigin: e.candidate?.feedOrigin,
        sourceTier: e.candidate?.sourceTier,
        matchedTracker: e.candidate?.matchedTracker,
      },
    })),
  };
}

export function writeViews(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const written: string[] = [];
  for (const name of readdirSync(dir)) {
    if (!/^triage-log(?:-\d{4}-W\d{2})?\.json$/.test(name)) continue;
    const log = JSON.parse(readFileSync(join(dir, name), 'utf8')) as Log;
    const write = (out: string, view: Log): void => { writeFileSync(join(dir, out), JSON.stringify(view)); written.push(out); };
    if (name !== 'triage-log.json') { write(name.replace(/\.json$/, '-view.json'), viewOf(log)); continue; }
    const { first, days } = splitView(viewOf(log));
    write('triage-log-view.json', first);
    for (const [day, view] of days) write(`triage-log-${day}-view.json`, view);
  }
  return written;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dir = resolve(process.argv[2] ?? 'public/_hourly');
  const written = writeViews(dir);
  console.log(`[triage-log-view] ${written.length ? written.join(', ') : 'no triage log in ' + dir}`);
}
