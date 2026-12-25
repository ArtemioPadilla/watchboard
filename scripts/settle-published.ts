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
 * Nor does a new event whose dated pages all came out more than OLD_SOURCE_DAYS
 * before its day, when none of them announced that day: it is another year's
 * story ("Djibo, May 11, 2026" out of an article of May 12, 2025). Its map
 * point goes with it. A page nobody could date saves nothing and condemns
 * nothing: without a dated page the event stays. The day in an address counts
 * only when the page answers: an agent can write "/2026/5/27/" itself.
 *
 * A source a run added whose page does not exist (404 or 410, asked twice) is
 * no source: it is taken off, with an error in the log, and an event left with
 * none goes out too. One a feed of ours carried is not asked.
 *
 * No model. Nightly finalize and the heavy scan's act job.
 *
 * Usage: npx tsx scripts/settle-published.ts [--base HEAD] [--tracker <slug>]
 *          [--since YYYY-MM-DD] [--candidates <file>] [--budget-seconds 90] [--dry-run]
 *   --since also fills the events already published since that day.
 * Exit 0 whatever it finds.
 */
import { appendFileSync, existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadPool, realDeps, type Deps } from './ci/prefetch-sources';
import { pageText } from './lib/evidence-check';
import { daysBetween, isStandingPage, normalizeUrl, OLD_SOURCE_DAYS, resolveEventDateStrict, urlDate } from './lib/event-lint';
import { announces, namesDate } from './lib/date-named';
import { appendProp, parseLocated, prop, removeProp, replaceValue, spliceOrStringify } from './lib/json-splice';
import { editRows } from './lib/rows-file';
import { changedEventFiles, eventsOfFile, readAtRef } from './lib/new-events';
import { blueskyThreadUrl, exactTime, extractMeta, parseBlueskyPostUrl, readBlueskyThread, sourceKindOf } from './lib/source-text';
import { dayOf, eventNodes } from './settle-why';
import { verificationStatus, type EventInput } from '../src/lib/event-verification';

/** The site shows the time for 48 hours; a day more for the zones. */
export const DAYS_BACK = 3;
const DAY = 86_400_000;
const PARALLEL = 6;

type Raw = Record<string, unknown>;
type Reader = Pick<Deps, 'fetchHtml' | 'fetchJson'>;
export interface PublishedOutcome { tracker: string; id: string; did: 'time' | 'no-time' | 'out' | 'gone'; url?: string; at?: string; /** The day of the newest page of an event taken out for being older than its date. */ old?: string }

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

/**
 * The day of an event's newest dated page when they are all much older than it
 * and none announced it; null when the date stands. Standing pages (a home
 * page, an official one, a live blog) carry a date that is not the story's.
 */
export async function oldSource(event: Raw, day: string, read: Reader): Promise<string | null> {
  const urls = sourcesOf(event).map((s) => str(s.url)).filter((u) => /^https?:/.test(u) && !isStandingPage(normalizeUrl(u) ?? ''));
  let newest: string | null = null;
  for (const url of urls) {
    const page = await read.fetchHtml(url).catch(() => null);
    if (!page || page.status < 100 || page.status >= 500 || missing(page.status)) continue;
    const out = urlDate(url) ?? (page?.html ? extractMeta(page.html, page.finalUrl).publishedAt?.slice(0, 10) : undefined);
    if (!out) continue;
    if (daysBetween(out, day) <= OLD_SOURCE_DAYS || (page?.html && announces(pageText(page.html), day, out))) return null;
    // A dated address nobody could open may have announced the day.
    if (!page?.html && daysBetween(out, day) <= 300) return null;
    if (!newest || out > newest) newest = out;
  }
  return newest;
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

const missing = (status: number): boolean => status === 404 || status === 410;
/** Is there no page at this address? Asked again after a while: a site can be wrong for a moment. */
async function pageIsGone(url: string, first: Reader, again: Reader, pause: number): Promise<boolean> {
  if (parseBlueskyPostUrl(url) || !missing(await first.fetchHtml(url).then((p) => p.status, () => 0))) return false;
  await new Promise((r) => setTimeout(r, pause));
  return missing(await again.fetchHtml(url).then((p) => p.status, () => 0));
}

/** The map points a run wrote for the events that went out (they carry the event's id). */
function dropPoints(root: string, tracker: string, ids: ReadonlySet<string>): void {
  const path = join(root, 'trackers', tracker, 'data', 'map-points.json');
  if (!existsSync(path)) return;
  try {
    const text = readFileSync(path, 'utf8');
    const next = editRows(text, new Map([...ids].map((id) => [id, null])));
    if (next !== text) writeFileSync(path, next);
  } catch { /* unreadable: hold-broken-trackers.ts answers for it */ }
}

export async function settlePublished(root: string, o: { base: string; today: string; tracker?: string; since?: string; candidates?: string; dryRun?: boolean; read?: Reader; budgetMs?: number; clock?: () => number; pauseMs?: number }): Promise<PublishedOutcome[]> {
  const clock = o.clock ?? Date.now;
  const deadline = clock() + (o.budgetMs ?? 90_000);
  const net = o.read ?? realDeps;
  const pages = new Map<string, ReturnType<Reader['fetchHtml']>>();
  // The time and the day come from the same page: one request.
  const read: Reader = { fetchJson: (u) => net.fetchJson(u), fetchHtml: (u) => pages.get(u) ?? pages.set(u, net.fetchHtml(u)).get(u)! };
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
  const work: { file: string; text: string; doc: unknown; events: Raw[]; had: Raw[]; partition: boolean; drop: Set<Raw>; gone: Set<Raw> }[] = [];
  const gone = new Map<string, Promise<boolean>>();
  const isGone = (url: string): Promise<boolean> => gone.get(url) ?? gone.set(url, clock() > deadline ? Promise.resolve(false) : pageIsGone(url, read, net, o.pauseMs ?? 5_000)).get(url)!;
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
    const w = { file, text, doc, events: list.map((e) => e.event), had: eventsOfFile(JSON.parse(text), file).map((e) => e.event), partition: !!list[0]?.partitionDate, drop: new Set<Raw>(), gone: new Set<Raw>() };
    work.push(w);
    for (const e of list) {
      const id = str(e.event.id);
      const before = new Map(sourcesOf(was.get(id)).map((s) => [str(s.url), str(s.publishedAt)]));
      const added = sourcesOf(e.event).filter((s) => /^https?:\/\//.test(str(s.url)) && !before.has(str(s.url)) && !known.has(normalizeUrl(str(s.url)) ?? ''));
      if (added.length) jobs.push(async () => {
        const dead: Raw[] = [];
        for (const s of added) if (await isGone(str(s.url))) { dead.push(s); out.push({ tracker, id, did: 'gone', url: str(s.url) }); }
        if (!dead.length) return;
        for (const s of dead) w.gone.add(s);
        if (sourcesOf(e.event).some((s) => !w.gone.has(s))) return;
        // Published before with other sources: a person's to look at, not a run's to delete.
        if (was.has(id)) { for (const s of dead) w.gone.delete(s); return; }
        if (w.drop.has(e.event)) return;
        w.drop.add(e.event);
        out.push({ tracker, id, did: 'out' });
      });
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
      const day = was.has(id) ? '' : dayOf(e);
      if (day) jobs.push(async () => {
        if (clock() > deadline) return;
        // A feed item of these days is no old page, whatever its address says.
        if (sourcesOf(e.event).some((s) => daysBetween((known.get(normalizeUrl(str(s.url)) ?? '') ?? '1990-01-01').slice(0, 10), day) <= OLD_SOURCE_DAYS)) return;
        const old = await oldSource(e.event, day, read);
        if (!old || w.drop.has(e.event)) return;
        w.drop.add(e.event);
        out.push({ tracker, id, did: 'out', old });
      });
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
    if (w.drop.size || w.gone.size) {
      if (w.gone.size) {
        for (const e of w.events) {
          if (!sourcesOf(e).some((s) => w.gone.has(s))) continue;
          const lost = new Set(sourcesOf(e).filter((s) => w.gone.has(s)).map((s) => str(s.url)));
          e.sources = sourcesOf(e).filter((s) => !w.gone.has(s));
          if (Array.isArray(e.media)) e.media = (e.media as Raw[]).filter((m) => !lost.has(str(m?.url)));
          // What is left may no longer hold it up (mark-unverified-events.ts ran before).
          if (!e.status && verificationStatus(e as EventInput).status) e.status = 'unverified';
        }
      }
      if (w.partition) w.doc = w.events.filter((e) => !w.drop.has(e));
      else for (const era of w.doc as { events?: Raw[] }[]) if (Array.isArray(era.events)) era.events = era.events.filter((e) => !w.drop.has(e));
      if (!o.dryRun) dropPoints(root, w.file.split('/')[1], new Set([...w.drop].map((e) => str(e.id))));
      if (w.partition && !(w.doc as Raw[]).length) {
        if (!o.dryRun) rmSync(join(root, w.file));
        continue;
      }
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
  const dead = out.filter((o) => o.did === 'gone').map((o) => `${o.tracker}/${cell(o.id)}: there is no page at ${cell(o.url)}`);
  for (const line of dead) console.log(`::error title=Source does not exist::${line}`);
  const gone = out.filter((o) => o.did === 'out').map((o) => `${o.tracker}/${cell(o.id)}: ${!o.old && !o.url ? 'none of its sources exists' : o.old ? `its newest source is of ${cell(o.old)}, and does not announce the day` : `no day, and ${cell(o.url)} names it`}`);
  for (const line of gone) console.log(`[published] taken out ${line}`);
  const timed = out.filter((o) => o.did === 'time').length;
  const summary = `${timed} source(s) with their time, ${out.filter((o) => o.did === 'no-time').length} that give none, ${gone.length} event(s) with no day, a false one or no source that exists taken out, ${dead.length} source(s) that do not exist taken off`;
  console.log(`[published] ${summary}`);
  if (process.env.GITHUB_STEP_SUMMARY && out.length) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### When the sources came out: ${summary}\n\n${[...gone, ...dead].map((l) => `- ${l}\n`).join('')}\n`);
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main(process.argv.slice(2)).then((c) => process.exit(c));
