#!/usr/bin/env tsx
/**
 * settle-new-events.ts — the hourly act job's deterministic pass over the
 * events its agent just wrote (scripts/lib/event-merge.ts):
 *
 *   1. a new event that is the same incident as one already on `main` (same
 *      day ±2, the linter's duplicate rule) is merged into it: its sources
 *      join the old event, which may lose its "unverified" mark;
 *   2. pipeline notes in the text of the new events move to confidenceReason;
 *   3. the new events are held to the one "unverified" rule as breaking events.
 *
 * Writes the merge map (new id → existing id) to --out, so the digest names
 * the event that exists (scripts/ci/write-breaking-digest.ts, MERGED_EVENTS_FILE).
 *
 * Usage: npx tsx scripts/ci/settle-new-events.ts --tracker <slug> [--base HEAD] [--out /tmp/merged-events.json] [--dry-run]
 * Exit 0 always unless the arguments are wrong (2): a failure here must not
 * cost the run its data, which validation still gates.
 */
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { settleNewEvents, type Ev } from '../lib/event-merge';
import { changedEventFiles, readAtRef } from '../lib/new-events';

const DAY = /^(\d{4}-\d{2}-\d{2})\.json$/;

function arg(argv: string[], flag: string): string | undefined {
  const i = argv.indexOf(flag);
  return i >= 0 ? argv[i + 1] : undefined;
}

function shift(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

export function main(argv: string[], root = process.cwd(), now = new Date()): number {
  const tracker = arg(argv, '--tracker') ?? '';
  if (!/^[a-z0-9][a-z0-9-]{0,59}$/.test(tracker)) {
    console.error(`[settle-new-events] invalid --tracker "${tracker}"`);
    return 2;
  }
  const base = arg(argv, '--base') ?? 'HEAD';
  const out = arg(argv, '--out');
  const write = !argv.includes('--dry-run');
  const evDir = join(root, 'trackers', tracker, 'data', 'events');
  if (!existsSync(evDir)) {
    console.log(`[settle-new-events] ${tracker}: no events directory`);
    return 0;
  }

  let changed: string[];
  try {
    const prefix = `trackers/${tracker}/data/events/`;
    changed = changedEventFiles(root, base).filter((f) => f.startsWith(prefix));
  } catch (e) {
    console.log(`::warning::settle-new-events: could not diff against ${base} (${(e as Error).message}); nothing settled`);
    return 0;
  }
  const changedDates = changed.map((f) => f.slice(f.lastIndexOf('/') + 1).match(DAY)?.[1]).filter((d): d is string => !!d);
  if (changedDates.length === 0) {
    console.log(`[settle-new-events] ${tracker}: no event partition changed`);
    if (out) writeFileSync(out, '{}');
    return 0;
  }

  // Window: the changed days ±2, the days an incident may have been filed under.
  const from = shift([...changedDates].sort()[0], -2);
  const to = shift([...changedDates].sort().slice(-1)[0], 2);
  const partitions = new Map<string, Ev[]>();
  const baseIds = new Map<string, Set<string>>();
  for (const f of readdirSync(evDir).sort()) {
    const date = f.match(DAY)?.[1];
    if (!date || date < from || date > to) continue;
    let events: unknown;
    try {
      events = JSON.parse(readFileSync(join(evDir, f), 'utf8'));
    } catch {
      continue; // validation reports it
    }
    if (!Array.isArray(events)) continue;
    partitions.set(date, events.filter((e) => e && typeof e === 'object') as Ev[]);
    const rel = `trackers/${tracker}/data/events/${f}`;
    const ids = new Set<string>();
    if (changed.includes(rel)) {
      try {
        const prev = readAtRef(root, base, rel);
        const parsed = prev ? (JSON.parse(prev) as unknown) : [];
        if (Array.isArray(parsed)) for (const e of parsed) if (e && typeof e === 'object') ids.add(String((e as Ev).id));
      } catch {
        /* a new or unparseable base file: every event in it is new */
      }
      baseIds.set(date, ids);
    }
  }
  const isNew = (date: string, id: string) => baseIds.has(date) && !baseIds.get(date)!.has(id);
  const res = settleNewEvents(partitions, isNew, now.toISOString());

  for (const a of res.actions) {
    console.log(`[settle-new-events] ${tracker} ${a.kind} ${a.date} ${a.id}${a.into ? ` → ${a.into}` : ''}: ${a.detail}`);
  }
  if (write) {
    for (const [date, events] of res.files) writeFileSync(join(evDir, `${date}.json`), JSON.stringify(events, null, 2));
  }
  if (out) writeFileSync(out, JSON.stringify(res.merged));
  const count = (k: string) => res.actions.filter((a) => a.kind === k).length;
  console.log(
    `[settle-new-events] ${tracker}: ${write ? '' : 'dry run: '}${count('merged')} merged into existing events, ` +
      `${count('cleaned')} cleaned of pipeline notes, ${count('marked')} marked unverified`,
  );
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2));
}
