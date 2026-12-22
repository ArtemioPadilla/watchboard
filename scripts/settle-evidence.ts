#!/usr/bin/env tsx
/**
 * settle-evidence.ts — a quotation, a curve or a claim's source that a run
 * added or changed stays only if the page it links says so (plan 0.2).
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
import { classifySource } from '../src/lib/source-tiers';
import { realDeps } from './ci/prefetch-sources';
import { checkQuote, checkSeries, pageText, type Verdict } from './lib/evidence-check';

type Row = Record<string, unknown> & { id?: unknown };
export interface PageRead { status: number; text: string }
export type Fetcher = (url: string) => Promise<PageRead>;
export interface Outcome { tracker: string; rowId: string; kind: 'quote' | 'series' | 'claim-source'; url: string; kept: boolean; reason?: string }

const CONCURRENCY = 6;
const str = (v: unknown) => (typeof v === 'string' ? v : '');
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export const fetchPage: Fetcher = async (url) => {
  const r = await realDeps.fetchHtml(url);
  return { status: r.status, text: r.html ? pageText(r.html) : '' };
};

/** The tier the table allows; an aggregator link names no publisher, so it is no evidence. */
function tiered<T extends { name: string; url: string; tier: 1 | 2 | 3 | 4 }>(s: T): T | null {
  const c = classifySource(s);
  if (c.kind === 'aggregator') return null;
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

const FILES = { political: 'political.json', econ: 'econ.json', claims: 'claims.json' } as const;

function rowsOf(text: string): Row[] {
  try {
    const v = JSON.parse(text);
    return Array.isArray(v) ? v.filter((r) => r && typeof r === 'object') : [];
  } catch {
    return [];
  }
}

export async function settle(root: string, opts: { base: string; tracker?: string; dryRun?: boolean; read?: Fetcher; budgetMs?: number; clock?: () => number }): Promise<Outcome[]> {
  const clock = opts.clock ?? Date.now;
  const deadline = clock() + (opts.budgetMs ?? 180_000);
  const cache = new Map<string, Promise<PageRead>>();
  const read: Fetcher = (url) => {
    if (clock() > deadline) return Promise.reject(new Error('time budget spent'));
    const hit = cache.get(url) ?? (opts.read ?? fetchPage)(url);
    cache.set(url, hit);
    return hit;
  };
  const work: Array<{ path: string; text: string; rows: Row[]; before: string; jobs: Array<() => Promise<Outcome[]>> }> = [];
  for (const slug of opts.tracker ? [opts.tracker] : readdirSync(join(root, 'trackers')).sort()) {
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
      work.push({ path, text, rows, before: JSON.stringify(rows), jobs: rows.map((r) => () => settleRow(kind, slug, r, base.get(r.id), read)) });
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
      if (JSON.stringify(w.rows) !== w.before) writeFileSync(w.path, JSON.stringify(w.rows, null, 2) + (w.text.endsWith('\n') ? '\n' : ''));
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
  console.log(`[evidence] quotes ${n('quote', true)} kept, ${n('quote', false)} dropped · curves ${n('series', true)}/${n('series', false)} · claim sources ${n('claim-source', true)}/${n('claim-source', false)}`);
  if (process.env.GITHUB_STEP_SUMMARY && out.length) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### Quotations, curves and claim sources checked against their page\n\n| tracker | row | what | result |\n|---|---|---|---|\n${out.map((o) => `| ${o.tracker} | ${cell(o.rowId)} | ${o.kind} | ${o.kept ? 'kept' : `dropped: ${cell(o.reason ?? '')}`} |`).join('\n')}\n\n`);
  }
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main(process.argv.slice(2)).then((c) => process.exit(c));
