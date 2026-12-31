/**
 * history.ts — a page for the facts of the timelines that only name their
 * source (plan 1.4). Pure but for the page reader it is handed.
 *
 * On 2026-12-24, 3,667 of the 7,464 facts of the timelines had no source a
 * reader could open: "SEDENA", "Reuters", and nothing to press. A session
 * looks for the page and writes down where it is and the sentence that says
 * it; this file opens the page and adds the link only when that sentence, the
 * year and the words and figures of the fact are on it. The fact itself is
 * never touched.
 */
import { isPublisherNamed } from '../../src/lib/figure-source.js';
import { reportsDeaths } from '../../src/lib/event-verification.js';
import type { Source, TimelineEra } from '../../src/lib/schemas.js';
import { classifySource, hostOf, majorOutletForHost } from '../../src/lib/source-tiers.js';
import { resolveEventDate } from '../../src/lib/timeline-utils.js';
import { namesDate } from '../lib/date-named.js';
import { MIN_QUOTE_WORDS, plainWords, quoteSegments, type Verdict } from '../lib/evidence-check.js';
import { aboutLabel, figuresIn, sharedWords, usablePage } from '../lib/figure-link.js';
import { appendProp, parseLocated, prop, replaceValue, spliceOrStringify, type TextEdit } from '../lib/json-splice.js';
import type { Fetcher } from '../settle-evidence.js';

/**
 * Facts a night, and how many one session looks for. 60 until 2026-12-30: 35 a
 * night kept their page, for an end in April. Seven sessions without CLAUDE.md
 * should cost about what four did with it.
 */
export const HISTORY_PER_RUN = 105;
export const HISTORY_PER_SESSION = 15;
/** One topic does not take the whole night. */
export const HISTORY_PER_TOPIC = 15;
/** A fact whose page was not found is looked for again after this. */
export const HISTORY_RETRY_DAYS = 45;

const DAY = 86_400_000;

export interface Fact { tracker: string; id: string; year: string; title: string; detail: string; sources: Source[] }
export interface HistoryRef { tracker: string; id: string }
/** Topic → fact → the day its page was looked for and not found. */
export type HistoryFailed = Record<string, Record<string, string>>;

/** Attacks, wars and disasters whose title does not say anybody died. */
const GRAVE = /\b(?:airstrikes?|assassinat\w*|attack\w*|bomb\w*|coup|earthquake|executions?|genocide|invasion|massacres?|shot down|shoot\w*|siege|strikes?|war)\b/i;

export const isUnlinked = (e: { sources?: readonly { url?: string }[] }): boolean => !(e.sources ?? []).some((s) => s.url);

export function unlinkedFacts(tracker: string, eras: readonly TimelineEra[]): Fact[] {
  return eras.flatMap((era) => era.events.filter(isUnlinked).map((e) => ({ tracker, id: e.id, year: e.year, title: e.title, detail: e.detail, sources: e.sources ?? [] })));
}

/** The most read topics first; inside each, the facts of deaths, attacks and wars before the rest. */
export function pickHistory(topics: ReadonlyMap<string, readonly Fact[]>, failed: HistoryFailed, readers: ReadonlyMap<string, number>, now: Date, opts: { only?: string; count?: number } = {}): HistoryRef[] {
  const free = (f: Fact) => { const at = failed[f.tracker]?.[f.id]; return !at || (now.getTime() - Date.parse(at)) / DAY >= HISTORY_RETRY_DAYS; };
  const grave = (f: Fact) => (reportsDeaths(f.title) || GRAVE.test(f.title) ? 0 : 1);
  return [...topics]
    .filter(([slug]) => !opts.only || slug === opts.only)
    .map(([slug, facts]) => ({ slug, facts: facts.filter(free) }))
    .sort((a, b) => (readers.get(b.slug) ?? 0) - (readers.get(a.slug) ?? 0) || b.facts.length - a.facts.length || a.slug.localeCompare(b.slug))
    .flatMap(({ facts }) => [...facts].sort((a, b) => grave(a) - grave(b)).slice(0, opts.only ? HISTORY_PER_RUN : HISTORY_PER_TOPIC))
    .slice(0, opts.count ?? HISTORY_PER_RUN)
    .map(({ tracker, id }) => ({ tracker, id }));
}

export function batches(refs: readonly HistoryRef[], size = HISTORY_PER_SESSION): HistoryRef[][] {
  const out: HistoryRef[][] = [];
  for (let i = 0; i < refs.length; i += size) out.push(refs.slice(i, i + size));
  return out;
}

const no = (reason: string): Verdict => ({ ok: false, reason });

/** Does the page tell this fact, in the sentence the session copied from it? */
export function checkFact(fact: Fact, phrase: string, page: string): Verdict {
  const text = ` ${plainWords(page)} `;
  const parts = quoteSegments(phrase);
  const words = parts.join(' ').split(' ').filter(Boolean).length;
  if (words < MIN_QUOTE_WORDS) return no(`the sentence has only ${words} literal word(s)`);
  if (parts.some((p) => !text.includes(` ${p} `))) return no('the page does not print the sentence');
  const years = fact.year.match(/\b(?:1\d|20)\d\d\b/g) ?? [];
  if (years.length && !years.some((y) => text.includes(` ${y} `))) return no(`the page does not name ${years[0]}`);
  const wanted = figuresIn(fact.title).filter((f) => !f.year);
  if (wanted.length) {
    const have = figuresIn(page);
    const found = wanted.filter((w) => have.some((h) => Math.abs(h.n - w.n) <= Math.max(h.slack, w.slack))).length;
    if (found < wanted.length / 2) return no('the page does not give the figures of the fact');
  }
  // The sentence itself has to be about it: a true line of a page on something else proves nothing.
  const told = sharedWords(phrase, `${fact.title} ${fact.detail}`).hit;
  if (told < 2) return no('the sentence is about something else');
  const share = aboutLabel(fact.title, page);
  // A title of three words ("Bucha Massacre Discovered") may share one with the page that tells it best.
  if (share >= 0.5 || (share > 0 && told >= 4)) return { ok: true };
  // In another language only the names match, so the day has to.
  const day = resolveEventDate(fact.year);
  return share >= 0.25 && day && /\d.*\d{4}/.test(fact.year) && namesDate(page, day) ? { ok: true } : no('the page is about something else');
}

/** The fact's sources with the page added: to the source it is of, or as one more. */
export function withPage(sources: readonly Source[], url: string, name: string): Source[] {
  const best = classifySource({ url }).bestTier;
  const i = sources.findIndex((s) => !s.url && isPublisherNamed(url, s.name));
  if (i >= 0) return sources.map((s, j) => (j === i ? { ...s, tier: Math.max(s.tier, best) as Source['tier'], url } : s));
  const host = hostOf(url) ?? url;
  const own = majorOutletForHost(host)?.name ?? (name && isPublisherNamed(url, name) ? name.slice(0, 80) : host);
  return [...sources, { name: own, tier: best, url }];
}

/** timeline.json with new sources on some facts, every other byte as it was. */
export function writeSources(text: string, changes: ReadonlyMap<string, Source[]>): string {
  const eras = JSON.parse(text) as TimelineEra[];
  const root = parseLocated(text);
  const edits: TextEdit[] = [];
  eras.forEach((era, i) => era.events.forEach((e, j) => {
    const next = changes.get(e.id);
    if (!next || !isUnlinked(e)) return;
    const eraNode = root.kind === 'array' ? root.items[i] : undefined;
    const events = eraNode && prop(eraNode, 'events')?.value;
    const node = events?.kind === 'array' ? events.items[j] : undefined;
    const list = node && prop(node, 'sources')?.value;
    if (list?.kind === 'array') next.forEach((s, k) => {
      const item = list.items[k];
      if (item) {
        if (s.tier !== e.sources[k].tier) { const t = replaceValue(item, 'tier', s.tier); if (t) edits.push(t); }
        if (s.url !== e.sources[k].url) edits.push(replaceValue(item, 'url', s.url) ?? appendProp(text, item, 'url', s.url));
        return;
      }
      const last = list.items.at(-1);
      const indent = last ? text.slice(text.lastIndexOf('\n', last.start) + 1, last.start) : '';
      const own = last && /^\s*$/.test(indent);
      edits.push({ start: last?.end ?? list.start + 1, end: last?.end ?? list.start + 1, text: `${last ? ',' : ''}${own ? `\n${indent}` : last ? ' ' : ''}${JSON.stringify(s)}` });
    });
    e.sources = next;
  }));
  if (!edits.length) return text;
  const plain = JSON.stringify(eras, null, 2) + (text.endsWith('\n') ? '\n' : '');
  const canonical = JSON.stringify(JSON.parse(text), null, 2) + (text.endsWith('\n') ? '\n' : '') === text;
  return canonical ? plain : spliceOrStringify(text, edits, eras).text;
}

export interface HistoryResult extends HistoryRef { kept: boolean; url?: string; reason?: string; sources?: Source[] }

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/** What a session proposed for the facts it was asked about, checked against each page. */
export async function judgeHistory(refs: readonly HistoryRef[], facts: ReadonlyMap<string, Fact>, raw: unknown, read: Fetcher): Promise<HistoryResult[]> {
  const rows = (Array.isArray(raw) ? raw : []).filter((x): x is Record<string, unknown> => !!x && typeof x === 'object');
  const queue = [...refs.entries()];
  const out: HistoryResult[] = [];
  await Promise.all(Array.from({ length: 6 }, async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      const [i, ref] = next;
      const fact = facts.get(`${ref.tracker}/${ref.id}`);
      const got = rows.find((r) => r.tracker === ref.tracker && r.id === ref.id);
      const refuse = (reason: string) => { out[i] = { ...ref, kept: false, reason }; };
      if (!fact) { refuse('it has a link by now, or is gone'); continue; }
      const url = str(got?.url);
      if (!got || !url) { refuse('not found by the session'); continue; }
      const usable = usablePage(url);
      if (!usable.ok) { refuse(usable.reason); continue; }
      let page = { status: 0, text: '' };
      try { page = await read(url); } catch { /* told below */ }
      if (page.status < 200 || page.status >= 300 || !page.text) { refuse(`the page could not be read (HTTP ${page.status})`); continue; }
      const v = checkFact(fact, str(got.phrase), page.text);
      if (!v.ok) { refuse(v.reason); continue; }
      out[i] = { ...ref, kept: true, url, sources: withPage(fact.sources, url, str(got.name)) };
    }
  }));
  return out;
}

export interface HistoryProgress { /** Facts of the timelines. */ total: number; /** Of them, without a page to open. */ unlinked: number; /** Links added a day, over the last two weeks. */ perDay: number | null; /** When none is left at that pace. */ done: string | null }

export function historyProgress(series: readonly { date: string; historyUnlinked?: number; historyTotal?: number }[], lastRun = 0): HistoryProgress | undefined {
  const known = series.filter((s) => s.historyUnlinked !== undefined).slice(-15);
  const last = known.at(-1);
  if (!last) return undefined;
  const days = (Date.parse(last.date) - Date.parse(known[0].date)) / DAY;
  const pace = days >= 1 ? (known[0].historyUnlinked! - last.historyUnlinked!) / days : lastRun;
  const perDay = Math.round(pace * 10) / 10;
  return {
    total: last.historyTotal ?? 0,
    unlinked: last.historyUnlinked!,
    perDay: perDay > 0 ? perDay : null,
    done: !last.historyUnlinked ? last.date : perDay > 0 ? new Date(Date.parse(last.date) + Math.ceil(last.historyUnlinked / perDay) * DAY).toISOString().slice(0, 10) : null,
  };
}
