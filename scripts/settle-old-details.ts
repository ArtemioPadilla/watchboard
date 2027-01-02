#!/usr/bin/env tsx
/**
 * settle-old-details.ts — takes out of the texts written before 20 Dec 2026
 * what none of their pages says (rules and why: scripts/lib/old-details.ts).
 * No model, no quota: it reads pages. Run by old-details.yml.
 *
 *   npx tsx scripts/settle-old-details.ts [--limit 800] [--budget-seconds 900] [--dry-run] [--report out.json]
 *
 * The most read topics first. What was read, and what needs a person or a
 * model (`ask`: the first sentence fails), is kept in scripts/state/old-details.json,
 * so each event is read once; one whose pages did not open is tried again
 * after RETRY_DAYS.
 */
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { resolveEventDate } from '../src/lib/timeline-utils';
import { fetchPage, type Fetcher } from './settle-evidence';
import { usablePage } from './lib/figure-link';
import { isSection, numbersOf, readAgainst } from './lib/old-details';
import { topicReaders } from './lib/topic-readers';

export const RULES_FROM = '2026-12-20';
export const RETRY_DAYS = 90;
const STATE = 'scripts/state/old-details.json';
const DAY = 86_400_000;

interface Ev { id: string; year: string; title: string; detail: string; sources?: { url?: string }[] }
interface Job { tracker: string; file: string; ev: Ev }
interface State { version: 1; /** `tracker/id` → the day it was read, or could not be (`-` before the day). */ read: Record<string, string>; ask: Record<string, string>; totals: { read: number; trimmed: number; sentences: number } }

export function jobs(root: string, state: State, readers: ReadonlyMap<string, number>, today: string): Job[] {
  const out: Job[] = [];
  const slugs = readdirSync(join(root, 'trackers')).filter((s) => existsSync(join(root, 'trackers', s, 'tracker.json')));
  for (const tracker of slugs.sort((a, b) => (readers.get(b) ?? 0) - (readers.get(a) ?? 0) || a.localeCompare(b))) {
    const dir = join('trackers', tracker, 'data');
    const files = existsSync(join(root, dir, 'events')) ? readdirSync(join(root, dir, 'events')).filter((f) => f.endsWith('.json') && f < RULES_FROM).sort().reverse().map((f) => join(dir, 'events', f)) : [];
    for (const file of [...files, join(dir, 'timeline.json')]) {
      if (!existsSync(join(root, file))) continue;
      const data = JSON.parse(readFileSync(join(root, file), 'utf8'));
      const events: Ev[] = file.endsWith('timeline.json') ? data.flatMap((e: { events: Ev[] }) => e.events) : data;
      for (const ev of events) {
        const seen = state.read[`${tracker}/${ev.id}`];
        if (seen && !(seen.startsWith('-') && (Date.parse(today) - Date.parse(seen.slice(1))) / DAY >= RETRY_DAYS)) continue;
        if ((resolveEventDate(String(ev.year)) ?? '') >= RULES_FROM) continue;
        // One sentence, or nothing a page would have to print: there is nothing to take out.
        if (!ev.detail || ev.detail.length < 200 || !numbersOf(ev.detail).length) continue;
        const urls = (ev.sources ?? []).flatMap((s) => (s.url ? [s.url] : []));
        if (urls.length && urls.every((u) => usablePage(u).ok && !isSection(u))) out.push({ tracker, file, ev });
      }
    }
  }
  return out;
}

/** The new text in place of the old and no other byte. Null when the old one is not there exactly once. */
export function replaceDetail(text: string, before: string, after: string): string | null {
  for (const old of [JSON.stringify(before), JSON.stringify(before).replace(/[\u0080-\uffff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)]) {
    const parts = text.split(old);
    if (parts.length === 2) return parts.join(JSON.stringify(after));
  }
  return null;
}

export async function run(root: string, opts: { limit: number; budgetMs: number; dryRun: boolean; read?: Fetcher; now?: Date }) {
  const today = (opts.now ?? new Date()).toISOString().slice(0, 10);
  const path = join(root, STATE);
  const state: State = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : { version: 1, read: {}, ask: {}, totals: { read: 0, trimmed: 0, sentences: 0 } };
  const queue = jobs(root, state, topicReaders(root), today);
  const left = queue.length;
  const until = Date.now() + opts.budgetMs;
  const log: { ref: string; removed: { sentence: string; why: string }[]; ask?: string }[] = [];
  const todo = queue.slice(0, opts.limit);
  let unread = 0;
  await Promise.all(Array.from({ length: 8 }, async () => {
    for (let j = todo.shift(); j && Date.now() < until; j = todo.shift()) {
      const ref = `${j.tracker}/${j.ev.id}`;
      const pages = await Promise.all(j.ev.sources!.map((s) => (opts.read ?? fetchPage)(s.url!).then((p) => (p.status >= 200 && p.status < 300 ? p.text : ''), () => '')));
      const r = readAgainst(j.ev, pages);
      if (!r) { state.read[ref] = `-${today}`; unread++; continue; }
      state.read[ref] = today;
      state.totals.read++;
      if (r.ask) state.ask[ref] = r.ask;
      if (r.removed.length || r.ask) log.push({ ref, removed: r.removed, ...(r.ask ? { ask: r.ask } : {}) });
      if (!r.removed.length) continue;
      const file = join(root, j.file);
      // Read again: another worker may have written this file since.
      const next = replaceDetail(readFileSync(file, 'utf8'), j.ev.detail, r.kept);
      if (next === null) continue;
      state.totals.trimmed++;
      state.totals.sentences += r.removed.length;
      if (!opts.dryRun) writeFileSync(file, next);
    }
  }));
  if (!opts.dryRun) writeFileSync(path, JSON.stringify(state, null, 1) + '\n');
  return { left, unread, log, state };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const arg = (f: string, d: string) => (process.argv.includes(f) ? process.argv[process.argv.indexOf(f) + 1] : d);
  const { left, unread, log, state } = await run(process.cwd(), { limit: Number(arg('--limit', '800')), budgetMs: Number(arg('--budget-seconds', '900')) * 1000, dryRun: process.argv.includes('--dry-run') });
  const report = arg('--report', '');
  if (report) writeFileSync(report, JSON.stringify(log, null, 1));
  const cut = log.filter((l) => l.removed.length);
  console.log(`[old-details] ${left} waiting; pages closed for ${unread}; ${cut.length} text(s) lost ${cut.reduce((n, l) => n + l.removed.length, 0)} sentence(s) no page supports; ${log.filter((l) => l.ask).length} need somebody (first sentence). In all: ${state.totals.read} read, ${state.totals.trimmed} trimmed, ${Object.keys(state.ask).length} to ask`);
}
