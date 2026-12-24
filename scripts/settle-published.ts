#!/usr/bin/env tsx
/**
 * settle-published.ts — the time a source was published, from the source
 * (plan 9.2), and no event without its day when the source says it.
 *
 * `publishedAt` on an event's source is never a model's: whatever a run wrote
 * there is taken out first. It is then filled for the events of the last
 * DAYS_BACK days with the time of the feed item (this scan's candidates, the
 * light scan's queue and log), else of the page: a Bluesky post's own time,
 * `article:published_time` or JSON-LD `datePublished`. A page that gives only
 * the day, or no zone, gives no time.
 *
 * A new event of `timeline.json` dated "December 2026" goes out when its own
 * source names the day it happened: the next run files it under it. (In a
 * daily partition the file is the day: fix-event-lint.ts.)
 *
 * No model. Nightly finalize and the heavy scan's act job.
 *
 * Usage: npx tsx scripts/settle-published.ts [--base HEAD] [--tracker <slug>]
 *          [--since YYYY-MM-DD] [--candidates <file>] [--budget-seconds 90] [--dry-run]
 *   --since also fills the events already published since that day.
 * Exit 0 whatever it finds.
 */
import { appendFileSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadPool, realDeps, type Deps } from './ci/prefetch-sources';
import { pageText } from './lib/evidence-check';
import { normalizeUrl, resolveEventDateStrict } from './lib/event-lint';
import { namesDate } from './lib/date-named';
import { appendProp, parseLocated, prop, removeProp, replaceValue, spliceOrStringify } from './lib/json-splice';
import { changedEventFiles, eventsOfFile, readAtRef } from './lib/new-events';
import { blueskyThreadUrl, exactTime, extractMeta, parseBlueskyPostUrl, readBlueskyThread, sourceKindOf } from './lib/source-text';
import { dayOf, eventNodes } from './settle-why';

/** The site shows the time for 48 hours; a day more for the zones. */
export const DAYS_BACK = 3;
const DAY = 86_400_000;
const PARALLEL = 6;

type Raw = Record<string, unknown>;
type Reader = Pick<Deps, 'fetchHtml' | 'fetchJson'>;
export interface PublishedOutcome { tracker: string; id: string; did: 'time' | 'no-time' | 'out'; url?: string; at?: string }

const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const sourcesOf = (e: Raw | undefined): Raw[] => (Array.isArray(e?.sources) ? e.sources.filter((s): s is Raw => !!s && typeof s === 'object') : []);

/** Item times the scans already read from the feeds, by URL. */
export function feedTimes(root: string, candidates?: string): Map<string, string> {
  const dir = join(root, 'public', '_hourly');
  const pool: { url: string; timestamp?: string }[] = loadPool(candidates, join(dir, 'pending-candidates.json'));
  try {
    const log = JSON.parse(readFileSync(join(dir, 'triage-log.json'), 'utf8')) as { entries?: { candidate?: { url?: string; timestamp?: string } }[] };
    for (const e of log.entries ?? []) if (e.candidate?.url) pool.push({ url: e.candidate.url, timestamp: e.candidate.timestamp });
  } catch { /* no log in this checkout */ }
  const out = new Map<string, string>();
  for (const c of pool) {
    const at = exactTime(c.timestamp);
    const key = normalizeUrl(c.url);
    if (at && key) out.set(key, at);
  }
  return out;
}

async function pageTime(url: string, read: Reader): Promise<string | undefined> {
  const kind = sourceKindOf(url);
  if (kind === 'aggregator') return undefined;
  const post = kind === 'bluesky' && parseBlueskyPostUrl(url);
  if (post) return exactTime(readBlueskyThread((await read.fetchJson(blueskyThreadUrl(post))).json)?.createdAt);
  const p = await read.fetchHtml(url);
  return p.html ? extractMeta(p.html, p.finalUrl).publishedTime : undefined;
}

const words = (s: string): string[] => [...new Set(s.toLowerCase().match(/\p{L}{5,}/gu) ?? [])];
/** Does a sentence of `text` about this event (two words of its title) name a day of `month` (YYYY-MM)? */
export function saysTheDay(text: string, title: string, month: string): boolean {
  const own = words(title);
  return text.split(/(?<=[.!?])\s+|\n/).some((s) => {
    const low = s.toLowerCase();
    return own.filter((w) => low.includes(w)).length >= 2 && Array.from({ length: 31 }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`).some((d) => namesDate(s, d));
  });
}

const MONTH = /^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?,? (\d{4})$/i;
/** "December 2026" → "2026-12"; null for a day, a bare year or anything else. */
function monthOnly(year: string): string | null {
  const m = MONTH.exec(year.trim());
  return m && !resolveEventDateStrict(year) ? `${m[2]}-${String('janfebmaraprmayjunjulaugsepoctnovdec'.indexOf(m[1].toLowerCase()) / 3 + 1).padStart(2, '0')}` : null;
}

export async function settlePublished(root: string, o: { base: string; today: string; tracker?: string; since?: string; candidates?: string; dryRun?: boolean; read?: Reader; budgetMs?: number; clock?: () => number }): Promise<PublishedOutcome[]> {
  const clock = o.clock ?? Date.now;
  const deadline = clock() + (o.budgetMs ?? 90_000);
  const read = o.read ?? realDeps;
  const back = new Date(Date.parse(o.today) - DAYS_BACK * DAY).toISOString().slice(0, 10);
  const files = new Set(changedEventFiles(root, o.base));
  if (o.since) {
    for (const slug of readdirSync(join(root, 'trackers'))) {
      const dir = join('trackers', slug, 'data', 'events');
      if (existsSync(join(root, dir))) for (const f of readdirSync(join(root, dir))) if (/^\d{4}-\d{2}-\d{2}\.json$/.test(f) && f.slice(0, 10) >= o.since) files.add(`${dir}/${f}`);
    }
  }
  const known = feedTimes(root, o.candidates);
  const asked = new Map<string, Promise<string | undefined>>();
  const timeOf = (url: string): Promise<string | undefined> => {
    const key = normalizeUrl(url) ?? url;
    const hit = asked.get(key) ?? (known.has(key) ? Promise.resolve(known.get(key)) : clock() > deadline ? Promise.resolve(undefined) : pageTime(url, read).catch(() => undefined));
    asked.set(key, hit);
    return hit;
  };
  const out: PublishedOutcome[] = [];
  const work: { file: string; text: string; doc: unknown; events: Raw[]; had: Raw[]; partition: boolean; drop: Set<Raw> }[] = [];
  const jobs: (() => Promise<void>)[] = [];

  for (const file of [...files].sort()) {
    const tracker = file.split('/')[1];
    if (o.tracker && tracker !== o.tracker) continue;
    const text = readFileSync(join(root, file), 'utf8');
    let doc: unknown;
    let list: ReturnType<typeof eventsOfFile>;
    try { doc = JSON.parse(text); list = eventsOfFile(doc, file); } catch { continue; } // hold-broken-trackers.ts answers for it
    const was = new Map<string, Raw>();
    try { for (const e of eventsOfFile(JSON.parse(readAtRef(root, o.base, file) ?? '[]'), file)) was.set(str(e.event.id), e.event); } catch { /* unreadable at the base: all is new */ }
    const w = { file, text, doc, events: list.map((e) => e.event), had: eventsOfFile(JSON.parse(text), file).map((e) => e.event), partition: !!list[0]?.partitionDate, drop: new Set<Raw>() };
    work.push(w);
    for (const e of list) {
      const id = str(e.event.id);
      const before = new Map(sourcesOf(was.get(id)).map((s) => [str(s.url), str(s.publishedAt)]));
      const recent = dayOf(e) >= back && dayOf(e) <= o.today;
      for (const s of sourcesOf(e.event)) {
        const url = str(s.url);
        if (s.publishedAt !== undefined && before.get(url) === s.publishedAt) continue;
        delete s.publishedAt;
        if (!recent || !/^https?:\/\//.test(url)) continue;
        jobs.push(async () => {
          const at = await timeOf(url);
          // A page cannot have come out tomorrow: its clock or its zone is wrong.
          if (at && Date.parse(at) <= clock() + 3_600_000) s.publishedAt = at;
          out.push({ tracker, id, url, did: s.publishedAt ? 'time' : 'no-time', ...(s.publishedAt ? { at } : {}) });
        });
      }
      const month = !w.partition && !was.has(id) ? monthOnly(str(e.event.year)) : null;
      if (month) jobs.push(async () => {
        for (const s of sourcesOf(e.event)) {
          if (clock() > deadline || !/^https?:/.test(str(s.url))) return;
          const html = await read.fetchHtml(str(s.url)).then((p) => p.html, () => '');
          if (!html || !saysTheDay(pageText(html), str(e.event.title), month)) continue;
          w.drop.add(e.event);
          out.push({ tracker, id, did: 'out', url: str(s.url) });
          return;
        }
      });
    }
  }
  await Promise.all(Array.from({ length: PARALLEL }, async () => { for (let j = jobs.shift(); j; j = jobs.shift()) await j(); }));

  for (const w of work) {
    let text = w.text;
    if (w.drop.size) {
      for (const era of w.doc as { events?: Raw[] }[]) if (Array.isArray(era.events)) era.events = era.events.filter((e) => !w.drop.has(e));
      text = `${JSON.stringify(w.doc, null, 2)}\n`;
    } else {
      const nodes = eventNodes(parseLocated(text), w.partition);
      const edits = w.events.flatMap((e, i) => {
        const node = nodes[i] && prop(nodes[i], 'sources')?.value;
        const items = node?.kind === 'array' ? node.items.filter((n) => n.kind === 'object') : [];
        const had = sourcesOf(w.had[i]);
        return sourcesOf(e).flatMap((s, j) => {
          const from = had[j]?.publishedAt;
          if (from === s.publishedAt || !items[j]) return [];
          const edit = s.publishedAt === undefined ? removeProp(text, items[j], 'publishedAt') : from === undefined ? appendProp(text, items[j], 'publishedAt', s.publishedAt) : replaceValue(items[j], 'publishedAt', s.publishedAt);
          return edit ? [edit] : [];
        });
      });
      if (!edits.length) continue;
      text = spliceOrStringify(text, edits, w.doc).text;
    }
    if (text !== w.text && !o.dryRun) writeFileSync(join(root, w.file), text);
  }
  return out;
}

export async function main(argv: string[], root = process.cwd()): Promise<number> {
  const arg = (f: string) => (argv.includes(f) ? argv[argv.indexOf(f) + 1] : undefined);
  const tracker = arg('--tracker');
  if (tracker !== undefined && (!/^[a-z0-9][a-z0-9-]{0,79}$/.test(tracker) || !existsSync(join(root, 'trackers', tracker)))) {
    console.error('[published] invalid --tracker');
    return 2;
  }
  const out = await settlePublished(root, {
    base: arg('--base') ?? 'HEAD', today: new Date().toISOString().slice(0, 10), tracker, since: arg('--since'), candidates: arg('--candidates'),
    dryRun: argv.includes('--dry-run'), budgetMs: Number(arg('--budget-seconds') ?? 90) * 1000,
  });
  // One line, no control characters: ids and addresses carry an agent's text.
  const cell = (s = '') => s.replace(/[\r\n]+/g, ' ').replace(/::/g, ': :').replace(/\|/g, '\\|').slice(0, 200);
  const gone = out.filter((o) => o.did === 'out').map((o) => `${o.tracker}/${cell(o.id)}: no day, and ${cell(o.url)} names it`);
  for (const line of gone) console.log(`[published] taken out ${line}`);
  const timed = out.filter((o) => o.did === 'time').length;
  const summary = `${timed} source(s) with their time, ${out.filter((o) => o.did === 'no-time').length} that give none, ${gone.length} event(s) without a day taken out`;
  console.log(`[published] ${summary}`);
  if (process.env.GITHUB_STEP_SUMMARY && out.length) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### When the sources came out: ${summary}\n\n${gone.map((l) => `- ${l}\n`).join('')}\n`);
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main(process.argv.slice(2)).then((c) => process.exit(c));
