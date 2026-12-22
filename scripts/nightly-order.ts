#!/usr/bin/env tsx
/**
 * nightly-order.ts — the nightly's cadence cap (rules in scripts/lib/nightly-order.ts).
 *
 * Reads the resolve step's `OVERDUE SLUG` lines on stdin and prints the slugs
 * the night takes, space-separated, on stdout (everything else on stderr).
 *
 * Usage:
 *   printf '%s' "$DUE_LIST" | npx tsx scripts/nightly-order.ts --cap 45 \
 *       [--clock /tmp/nightly-clock.json] [--deferred-out <file>] [--root <repo>] [--now ISO]
 *
 * --clock is the output of scripts/nightly-clock.ts (computed here when the
 * file is missing or unreadable). --deferred-out receives the slugs left for
 * the next night, space-separated (an empty file when none).
 */
import { existsSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ACTIVITY_WINDOW_DAYS, capDue, parseDueList, type DueActivity } from './lib/nightly-order';
import { nightlyClock } from './lib/nightly-clock';
import { topicReaders } from './lib/topic-readers';

const DAY_MS = 86_400_000;

/** Events in a tracker's daily partitions dated within the window ending at `now`. */
export function recentEventCount(root: string, slug: string, now: Date): number {
  const dir = join(root, 'trackers', slug, 'data', 'events');
  if (!existsSync(dir)) return 0;
  const from = new Date(now.getTime() - ACTIVITY_WINDOW_DAYS * DAY_MS).toISOString().slice(0, 10);
  let n = 0;
  for (const f of readdirSync(dir)) {
    const date = f.replace(/\.json$/, '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < from) continue;
    try {
      const list = JSON.parse(readFileSync(join(dir, f), 'utf8'));
      if (Array.isArray(list)) n += list.length;
    } catch { /* an unreadable partition counts as no events */ }
  }
  return n;
}

function main(): void {
  const arg = (name: string): string | undefined => {
    const i = process.argv.indexOf(name);
    return i >= 0 ? process.argv[i + 1] : undefined;
  };
  const root = arg('--root') ?? process.cwd();
  const now = arg('--now') ? new Date(arg('--now')!) : new Date();
  if (Number.isNaN(now.getTime())) throw new Error('--now is not a date');
  const due = parseDueList(readFileSync(0, 'utf8'));

  let clock: Record<string, string> | null = null;
  const clockFile = arg('--clock');
  if (clockFile) {
    try {
      const parsed = JSON.parse(readFileSync(clockFile, 'utf8'));
      if (parsed && typeof parsed === 'object' && Object.keys(parsed).length) clock = parsed;
    } catch { /* computed below */ }
  }
  clock ??= nightlyClock(root);

  const readers = topicReaders(root);
  const activity: Record<string, DueActivity> = {};
  for (const { slug } of due) {
    const last = clock[slug] ? Date.parse(clock[slug]) : NaN;
    activity[slug] = {
      events: recentEventCount(root, slug, now),
      readers: readers.get(slug) ?? 0,
      ...(Number.isNaN(last) ? {} : { daysSinceNightly: Math.round(((now.getTime() - last) / DAY_MS) * 10) / 10 }),
    };
  }
  const cut = capDue(due, activity, Number(arg('--cap')));
  const describe = (s: string) => `${s} (${activity[s].events ?? 0} ev/${ACTIVITY_WINDOW_DAYS}d)`;
  console.error(`nightly-order: ${due.length} due, ${cut.run.length} run, ${cut.deferred.length} deferred`);
  if (cut.deferred.length) console.error(`nightly-order: deferred ${cut.deferred.map(describe).join(', ')}`);
  const out = arg('--deferred-out');
  if (out) writeFileSync(out, cut.deferred.join(' '));
  process.stdout.write(cut.run.join(' ') + '\n');
}

// realpath: the script may be reached through a symlinked scripts/ directory.
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) main();
