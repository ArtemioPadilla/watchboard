#!/usr/bin/env npx tsx
/**
 * build-threads.ts — follow the stories several topics share and find the new
 * ones (plan 5.2, rules in src/lib/ontology/threads.ts). No model, no network.
 *
 *   npx tsx scripts/ontology/build-threads.ts [--date YYYY-MM-DD] [--from YYYY-MM-DD] [--dry-run]
 *
 * --from replays a day a week from then on, to start the file with the
 * stories of the last months (it then keeps the unnamed ones). Writes ontology/threads.json; edition.yml runs
 * it before the edition, whose session names what is new.
 */
import { writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { happeningMembership } from '../../src/lib/ontology/arcs-node';
import { eventKey } from '../../src/lib/ontology/relations';
import { followThreads, indexEvents, isNamed, ThreadFileSchema, type ThreadEvent, type ThreadFile, type ThreadRecord } from '../../src/lib/ontology/threads';
import { loadThreadFile, THREADS_FILE } from '../../src/lib/ontology/threads-node';
import { loadCorpus } from './lib/corpus';

export const METHOD =
  'A name several topics start using at once (src/lib/ontology/threads.ts): at least 3 facts of 2 topics on 2 days in 30, hardly used before, and events that share another name and part of what their titles say. Named, and checked to be one story, by a person or by the session of the daily edition.';

/** The corpus as the finder reads it: each event once, with the happening it belongs to. */
export function threadEvents(root: string): ThreadEvent[] {
  const membership = happeningMembership(join(root, 'trackers'));
  const seen = new Set<string>();
  return loadCorpus({ root }).events.flatMap((e): ThreadEvent[] => {
    const key = eventKey(e);
    if (seen.has(key)) return [];
    seen.add(key);
    return [{ tracker: e.tracker, id: e.id, date: e.date, title: e.title, detail: e.detail, happening: membership.get(key) }];
  });
}

/** One story per line inside `threads`, so a day's diff shows the stories that moved. */
export function serialiseThreads(file: ThreadFile): string {
  const { threads, ...head } = ThreadFileSchema.parse(file);
  const top = Object.entries(head).map(([k, v]) => `  ${JSON.stringify(k)}: ${JSON.stringify(v)},`).join('\n');
  return `{\n${top}\n  "threads": [\n${threads.map((t) => `    ${JSON.stringify(t)}`).join(',\n')}\n  ]\n}\n`;
}

export function writeThreads(root: string, dataAsOf: string, threads: ThreadRecord[]): void {
  writeFileSync(join(root, THREADS_FILE), serialiseThreads({ version: 1, method: METHOD, dataAsOf, threads }));
}

const addDays = (day: string, n: number): string => new Date(Date.parse(`${day}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);

function main(argv: string[]): void {
  const opt = (name: string): string | undefined => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
  const root = resolve(import.meta.dirname, '../..');
  const date = opt('--date') ?? new Date().toISOString().slice(0, 10);
  const days: string[] = [];
  for (let d = opt('--from') ?? date; d < date; d = addDays(d, 7)) days.push(d);
  days.push(date);
  if (days.some((d) => !/^\d{4}-\d{2}-\d{2}$/.test(d))) throw new Error('dates are YYYY-MM-DD');

  const index = indexEvents(threadEvents(root));
  const before = loadThreadFile(root, { fresh: true })?.threads ?? [];
  let threads = before;
  for (const d of days) threads = followThreads(index, threads, d, { forget: !opt('--from') });

  const old = new Map(before.map((t) => [t.id, t]));
  const added = threads.filter((t) => !old.has(t.id));
  const grown = threads.filter((t) => { const o = old.get(t.id); return o && !t.dropped && t.events.length > o.events.length; });
  console.log(`[build-threads] ${threads.filter(isNamed).length} stories shown, ${added.length} found, ${grown.length} continued, ${threads.filter((t) => !t.title && !t.dropped).length} waiting for a name`);
  for (const t of added) console.log(`  + ${t.id}: ${t.events.length} events, ${t.trackers.join(', ')}`);
  for (const t of grown) console.log(`  · ${t.id}: ${old.get(t.id)!.events.length} → ${t.events.length} events`);
  if (!argv.includes('--dry-run')) writeThreads(root, date, threads);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2));
