#!/usr/bin/env tsx
/**
 * settle-evidence.ts — a quotation, a curve, a claim's source or the page of a
 * figure that a run added or changed stays only if the page says so (plan 0.2,
 * 2.3).
 *
 * The site shows a quotation only with `quoteSource` and a curve only with
 * `series` + `seriesSource` (src/lib/evidence.ts), so a source field that
 * nobody opened would turn an invented quotation into a "sourced" one. For
 * every row whose evidence differs from --base this script opens the page
 * (safeFetch: public http(s) addresses only) and applies
 * scripts/lib/evidence-check.ts. What fails goes back to what it was on the
 * base, or is left out of a new row; the rest of the row stays. A page that
 * cannot be read (403, timeout, script-rendered) proves nothing: same result.
 * Tiers come from the fixed table, never from the agent.
 *
 * A figure (kpis, econ, casualties) whose value or source changed needs its
 * `sourceUrl` again: the one the run wrote, or the page of an event of the
 * topic that tells the same number (scripts/lib/figure-link.ts); with neither
 * it is left without a link and the site says so. Its `lastUpdated` cannot be
 * older than what it now says: a text changed on the 23rd was not last checked
 * on the 21st.
 *
 * Untouched rows are never read or rewritten.
 *
 * Usage: npx tsx scripts/settle-evidence.ts [--base HEAD] [--tracker <slug>]
 *          [--budget-seconds 180] [--dry-run]
 * Exit 0 whatever it finds: evidence that fails must not cost the run its data.
 */
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { EvidenceSourceSchema, QuoteSourceSchema, SeriesSchema } from '../src/lib/schemas';
import { classifySource, isAggregatorHost, hostOf } from '../src/lib/source-tiers';
import { resolveEventDate } from '../src/lib/timeline-utils';
import { realDeps } from './ci/prefetch-sources';
import { newestDay } from '../src/lib/figure-date';
import { spliceKpi } from './kpi-data/apply';
import { checkQuote, checkSeries, pageText, type Verdict } from './lib/evidence-check';
import { checkFigurePage, FIGURE_FILES, figureRow, linkCandidates, usablePage, type Candidate, type CitingEvent, type FigureFile } from './lib/figure-link';
import { loadTrackerCorpus } from './lib/new-events';

type Row = Record<string, unknown> & { id?: unknown };
export interface PageRead { status: number; text: string }
export type Fetcher = (url: string) => Promise<PageRead>;
export interface Outcome { tracker: string; rowId: string; kind: 'quote' | 'series' | 'claim-source' | 'figure'; url: string; kept: boolean; reason?: string }

const CONCURRENCY = 6;
const str = (v: unknown) => (typeof v === 'string' ? v : '');
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export const fetchPage: Fetcher = async (url) => {
  const r = await realDeps.fetchHtml(url);
  return { status: r.status, text: r.html && !r.html.startsWith('%PDF') ? pageText(r.html) : '' };
};

/** The tier the table allows; an aggregator link names no publisher, so it is no evidence. */
function tiered<T extends { name: string; url: string; tier: 1 | 2 | 3 | 4 }>(s: T): T | null {
  const c = classifySource(s);
  if (isAggregatorHost(hostOf(s.url) ?? '')) return null;
  return { ...s, tier: Math.max(s.tier, c.bestTier) as T['tier'] };
}

/** Put `keys` of `row` back to the base row's, or drop them. */
function restore(row: Row, base: Row | undefined, keys: readonly string[]): void {
  for (const k of keys) {
    if (base && k in base) row[k] = base[k];
    else delete row[k];
  }
}

export async function settleRow(kind: 'political' | 'econ' | 'claims', tracker: string, row: Row, base: Row | undefined, read: Fetcher): Promise<Outcome[]> {
  const rowId = str(row.id);
  const page = async (url: string): Promise<{ text: string } | { reason: string }> => {
    try {
      const p = await read(url);
      return p.status >= 200 && p.status < 300 && p.text ? { text: p.text } : { reason: `the page could not be read (HTTP ${p.status})` };
    } catch (e) {
      return { reason: `the page could not be read (${str((e as Error)?.message).slice(0, 80) || 'error'})` };
    }
  };
  const judge = async (url: string, check: (text: string) => Verdict): Promise<Verdict> => {
    const p = await page(url);
    return 'text' in p ? check(p.text) : { ok: false, reason: p.reason };
  };

  if (kind === 'political') {
    if (same(row.quote, base?.quote) && same(row.quoteSource, base?.quoteSource)) return [];
    if (!str(row.quote).trim() && row.quoteSource === undefined) return [];
    const parsed = QuoteSourceSchema.safeParse(row.quoteSource);
    const source = parsed.success ? tiered(parsed.data) : null;
    const v: Verdict = !parsed.success
      ? { ok: false, reason: row.quoteSource === undefined ? 'no quoteSource' : 'quoteSource is not valid' }
      : !source ? { ok: false, reason: 'an aggregator link is no source' }
        : await judge(source.url, (t) => checkQuote(str(row.quote), str(row.name), t));
    if (v.ok && source) row.quoteSource = source;
    else restore(row, base, ['quote', 'quoteSource']);
    return [{ tracker, rowId, kind: 'quote', url: parsed.success ? parsed.data.url : '', kept: v.ok, ...(v.ok ? {} : { reason: v.reason }) }];
  }

  if (kind === 'econ') {
    if (same(row.series, base?.series) && same(row.seriesSource, base?.seriesSource)) return [];
    if (row.series === undefined && row.seriesSource === undefined) return [];
    const series = SeriesSchema.safeParse(row.series);
    const parsed = EvidenceSourceSchema.safeParse(row.seriesSource);
    const source = parsed.success ? tiered(parsed.data) : null;
    const v: Verdict = !series.success ? { ok: false, reason: 'series is not valid' }
      : !source ? { ok: false, reason: 'no usable seriesSource' }
        : await judge(source.url, (t) => checkSeries(series.data, str(row.value), t));
    if (v.ok && source) row.seriesSource = source;
    else restore(row, base, ['series', 'seriesSource']);
    return [{ tracker, rowId, kind: 'series', url: parsed.success ? parsed.data.url : '', kept: v.ok, ...(v.ok ? {} : { reason: v.reason }) }];
  }

  // Claims: a link to where a position is stated. The page must exist; the
  // text of a position is a summary, so there are no literal words to find.
  if (row.sources === undefined || same(row.sources, base?.sources)) return [];
  const known = new Set((Array.isArray(base?.sources) ? base.sources : []).map((s) => str((s as Row)?.url)));
  const kept: unknown[] = [];
  const out: Outcome[] = [];
  for (const raw of Array.isArray(row.sources) ? row.sources : []) {
    const parsed = EvidenceSourceSchema.safeParse(raw);
    const source = parsed.success ? tiered(parsed.data) : null;
    const url = parsed.success ? parsed.data.url : '';
    let reason = !parsed.success ? 'not a valid source' : !source ? 'an aggregator link is no source' : '';
    if (source && !known.has(source.url)) {
      const p = await page(source.url);
      // Refused to a bot is not the same as missing.
      if ('reason' in p && !/HTTP (?:401|403|429)\)/.test(p.reason)) reason = p.reason;
    }
    if (source && !reason) kept.push(source);
    if (!known.has(url)) out.push({ tracker, rowId, kind: 'claim-source', url, kept: !reason, ...(reason ? { reason } : {}) });
  }
  if (kept.length) row.sources = kept;
  else delete row.sources;
  return out;
}

/** What a figure says; the rest of the row (colour, label, notes) does not move its date or its page. */
const FIGURE_TEXT = ['value', 'killed', 'injured', 'source', 'delta', 'change'] as const;
/** Pages tried for a figure: the run's own, then the topic's events. */
const PAGES_MAX = 3;

/** The events of a topic a figure's page can be looked for in. */
export function citingEvents(root: string, slug: string): CitingEvent[] {
  return loadTrackerCorpus(root, slug).events.flatMap(({ event, partitionDate }) => {
    const day = partitionDate ?? resolveEventDate(String(event.year ?? ''));
    const sources = (Array.isArray(event.sources) ? event.sources : []) as CitingEvent['sources'];
    return day && event.status !== 'unverified' && sources.some((s) => s?.url) ? [{ id: str(event.id), day, title: str(event.title), detail: str(event.detail), sources }] : [];
  });
}

/** The first page that backs the figure, and why the first one does not. */
export async function firstPage(file: FigureFile, row: Row, pages: readonly (string | Candidate)[], read: Fetcher): Promise<{ url?: string; reason?: string }> {
  let reason: string | undefined;
  for (const p of pages.slice(0, PAGES_MAX)) {
    const from = typeof p === 'string' ? undefined : p;
    const url = typeof p === 'string' ? p : p.url;
    let v: Verdict;
    try {
      const usable = usablePage(url);
      v = usable.ok ? checkFigurePage(figureRow(file, row), url, await read(url), from) : usable;
    } catch (e) {
      v = { ok: false, reason: `the page could not be read (${str((e as Error)?.message).slice(0, 80) || 'error'})` };
    }
    if (v.ok) return { url };
    reason ??= v.reason;
  }
  return { reason };
}

export async function settleFigure(file: FigureFile, tracker: string, row: Row, base: Row | undefined, events: () => CitingEvent[], read: Fetcher, today: string): Promise<Outcome[]> {
  if (row.dayCounter) return [];
  const moved = !base || FIGURE_TEXT.some((k) => str(row[k]) !== str(base[k]));
  if (moved && base && str(row.lastUpdated)) {
    const checked = str(row.lastUpdated).slice(0, 10);
    const named = [str(row.source), str(row.delta), str(row.change)].map((t) => newestDay(t, today, true) ?? '').sort().at(-1)!;
    if (row.lastUpdated === base.lastUpdated || named > checked) row.lastUpdated = today;
  }
  if (!moved && same(row.sourceUrl, base?.sourceUrl)) return [];
  const own = str(row.sourceUrl);
  const { url, reason } = await firstPage(file, row, [...(own ? [own] : []), ...linkCandidates(figureRow(file, row), events())], read);
  if (url) row.sourceUrl = url;
  else if (!moved && base?.sourceUrl) row.sourceUrl = base.sourceUrl;
  else delete row.sourceUrl;
  if (!own && !url) return [];
  return [{ tracker, rowId: str(row.id), kind: 'figure', url: url ?? own, kept: !!url, ...(url ? {} : { reason }) }];
}

const FILES = { political: 'political.json', econ: 'econ.json', claims: 'claims.json', kpis: 'kpis.json', casualties: 'casualties.json' } as const;

function rowsOf(text: string): Row[] {
  try {
    const v = JSON.parse(text);
    return Array.isArray(v) ? v.filter((r) => r && typeof r === 'object') : [];
  } catch {
    return [];
  }
}

/** The file with its rows as they are now, in its own layout: only what changed is rewritten. */
export function writeRows(text: string, rows: readonly Row[]): string {
  const before = rowsOf(text);
  if (same(before, rows)) return text;
  const end = text.endsWith('\n') ? '\n' : '';
  const plain = JSON.stringify(rows, null, 2) + end;
  if (JSON.stringify(before, null, 2) + end === text) return plain;
  let out = text;
  for (const [i, r] of rows.entries()) if (!same(r, before[i])) out = spliceKpi(out, str(r.id), r);
  return same(rowsOf(out), rows) ? out : plain;
}

export async function settle(root: string, opts: { base: string; tracker?: string; dryRun?: boolean; read?: Fetcher; budgetMs?: number; clock?: () => number; today?: string }): Promise<Outcome[]> {
  const clock = opts.clock ?? Date.now;
  const deadline = clock() + (opts.budgetMs ?? 180_000);
  const cache = new Map<string, Promise<PageRead>>();
  const read: Fetcher = (url) => {
    if (clock() > deadline) return Promise.reject(new Error('time budget spent'));
    const hit = cache.get(url) ?? (opts.read ?? fetchPage)(url);
    cache.set(url, hit);
    return hit;
  };
  const today = opts.today ?? new Date().toISOString().slice(0, 10);
  const work: Array<{ path: string; text: string; rows: Row[]; jobs: Array<() => Promise<Outcome[]>> }> = [];
  for (const slug of opts.tracker ? [opts.tracker] : readdirSync(join(root, 'trackers')).sort()) {
    let corpus: CitingEvent[] | undefined;
    const events = () => (corpus ??= citingEvents(root, slug));
    for (const kind of Object.keys(FILES) as Array<keyof typeof FILES>) {
      const rel = `trackers/${slug}/data/${FILES[kind]}`;
      const path = join(root, rel);
      if (!existsSync(path)) continue;
      const text = readFileSync(path, 'utf8');
      let baseText = '';
      try {
        baseText = execFileSync('git', ['show', `${opts.base}:${rel}`], { cwd: root, encoding: 'utf8', maxBuffer: 1 << 26, stdio: ['ignore', 'pipe', 'ignore'] });
      } catch { /* a new file */ }
      if (text === baseText) continue;
      const rows = rowsOf(text);
      const base = new Map(rowsOf(baseText).map((r) => [r.id, r]));
      const file = FIGURE_FILES.find((f) => f === FILES[kind]);
      work.push({ path, text, rows, jobs: rows.map((r) => async () => {
        const b = base.get(r.id);
        return [
          ...(kind === 'kpis' || kind === 'casualties' ? [] : await settleRow(kind, slug, r, b, read)),
          ...(file ? await settleFigure(file, slug, r, b, events, read, today) : []),
        ];
      }) });
    }
  }
  const queue = work.flatMap((w) => w.jobs);
  const out: Outcome[] = [];
  let next = 0;
  await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
    while (next < queue.length) out.push(...await queue[next++]());
  }));
  if (!opts.dryRun) {
    for (const w of work) {
      const out = writeRows(w.text, w.rows);
      if (out !== w.text) writeFileSync(w.path, out);
    }
  }
  return out.sort((a, b) => a.tracker.localeCompare(b.tracker) || a.rowId.localeCompare(b.rowId));
}

export async function main(argv: string[], root = process.cwd()): Promise<number> {
  const arg = (f: string) => (argv.includes(f) ? argv[argv.indexOf(f) + 1] : undefined);
  const tracker = arg('--tracker');
  if (tracker !== undefined && !/^[a-z0-9][a-z0-9-]{0,79}$/.test(tracker)) {
    console.error('[evidence] invalid --tracker');
    return 2;
  }
  const seconds = Number(arg('--budget-seconds') ?? 180);
  const out = await settle(root, { base: arg('--base') ?? 'HEAD', tracker, dryRun: argv.includes('--dry-run'), budgetMs: (Number.isFinite(seconds) ? seconds : 180) * 1000 });
  // One line, no control characters: ids and reasons carry text from the web.
  const cell = (s: string) => s.replace(/[\r\n]+/g, ' ').replace(/::/g, ': :').replace(/\|/g, '\\|').slice(0, 200);
  for (const o of out) console.log(`[evidence] ${o.kept ? 'kept' : 'dropped'} ${o.kind} ${o.tracker}/${cell(o.rowId)}${o.reason ? `: ${cell(o.reason)}` : ''}`);
  const n = (k: Outcome['kind'], kept: boolean) => out.filter((o) => o.kind === k && o.kept === kept).length;
  console.log(`[evidence] quotes ${n('quote', true)} kept, ${n('quote', false)} dropped · curves ${n('series', true)}/${n('series', false)} · claim sources ${n('claim-source', true)}/${n('claim-source', false)} · pages of figures ${n('figure', true)}/${n('figure', false)}`);
  if (process.env.GITHUB_STEP_SUMMARY && out.length) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### Quotations, curves, claim sources and figures checked against their page\n\n| tracker | row | what | result |\n|---|---|---|---|\n${out.map((o) => `| ${o.tracker} | ${cell(o.rowId)} | ${o.kind} | ${o.kept ? 'kept' : `dropped: ${cell(o.reason ?? '')}`} |`).join('\n')}\n\n`);
  }
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main(process.argv.slice(2)).then((c) => process.exit(c));
