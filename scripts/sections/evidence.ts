/**
 * evidence.ts — what of a sources session reaches the files (plan 0.4).
 *
 * scripts/settle-evidence.ts opens the page a row links and keeps the row only
 * if the words or the values are on it. This pass proposes rows by the dozen,
 * so it asks for more: a page nobody could read proves nothing even for a
 * claim, the page of a claim has to be about the claim, tier 4 never counts,
 * and a curve keeps the unit of the card it fills. What a curve changed from
 * is computed from the curve, not written by the session.
 */
import { seriesDateLabel } from '../../src/lib/evidence.js';
import type { Claim, EconItem, PolItem } from '../../src/lib/schemas.js';
import { plainWords } from '../lib/evidence-check.js';
import { settleRow, type Fetcher } from '../settle-evidence.js';
import type { Kind, SourcePlan } from './plan.js';

type Row = Record<string, unknown> & { id: string };
export interface RowResult { kind: Kind; id: string; kept: boolean; reason?: string }

const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

const LEADING = /[-−]?\d[\d,]*(?:\.\d+)?/;
const SCALE: Record<string, string> = { k: 'thousand', m: 'million', mn: 'million', bn: 'billion', b: 'billion', tn: 'trillion', t: 'trillion', thousand: 'thousand', million: 'million', billion: 'billion', trillion: 'trillion' };

/** "%", "$ billion": what the figure of a card is counted in. */
export function unitOf(value: string): string {
  const v = value.replace(/\([^)]*\)/g, ' ');
  const signs = [...new Set(v.match(/[%$€£¥₹₽₩]/g) ?? [])].sort();
  const after = v.slice((LEADING.exec(v)?.index ?? 0) + (LEADING.exec(v)?.[0].length ?? 0)).match(/^\s*([A-Za-z]+)/)?.[1]?.toLowerCase() ?? '';
  return [...signs, SCALE[after] ?? ''].filter(Boolean).join(' ');
}

/** A card about one closed period ("GDP (2024)", "1H 2026") is not one a newer figure can fill. */
export const isDatedCard = (label: string): boolean => /\b(?:1[89]|20)\d\d\b|\bQ[1-4]\b|\bH[12]\b/i.test(label);

/** "from 3.4% (Oct 2026)": the point before the last, in the card's own unit. */
export function changeFrom(value: string, series: readonly { date: string; value: number }[]): { change: string; direction: 'up' | 'down' } {
  const last = series[series.length - 1];
  const prev = series[series.length - 2];
  return {
    change: `from ${value.replace(LEADING, String(prev.value))} (${seriesDateLabel(prev.date)})`,
    direction: last.value >= prev.value ? 'up' : 'down',
  };
}

const COMMON = new Set('about after against all and any are been before between but can could did does for from had has have how into its more most not over should since than that the their them then there these they this those through under until was were what when where which while who whose why will with would'.split(' '));

/** Does the page talk about the question? Half of its significant words have to be there. */
export function aboutClaim(question: string, page: string): boolean {
  const words = [...new Set(plainWords(question).split(' ').filter((w) => w.length >= 4 && !COMMON.has(w)))];
  if (!words.length) return false;
  const text = ` ${plainWords(page)}`;
  // By stem: "strikes" is about "strike", "Iranian" about "Iran".
  return words.filter((w) => text.includes(` ${w.slice(0, Math.max(4, w.length - 2))}`)).length >= words.length / 2;
}

/** A page a robot may not open cannot be checked, so here it counts as missing. */
const strict = (read: Fetcher): Fetcher => async (url) => {
  const p = await read(url);
  return p.status === 401 || p.status === 403 || p.status === 429 ? { status: 451, text: '' } : p;
};

export interface TrackerData { political: PolItem[]; claims: Claim[]; econ: EconItem[] }

/**
 * Apply what a session wrote for the rows it was asked about. `data` is
 * changed in place; only rows of the plan, and only their evidence fields
 * (and a curve's figure), are ever touched.
 */
export async function applySources(plan: SourcePlan, data: TrackerData, raw: unknown, read: Fetcher, today: string): Promise<RowResult[]> {
  const r = obj(raw) ?? {};
  const list = (k: Kind) => (Array.isArray(r[k]) ? (r[k] as unknown[]).map(obj).filter((x): x is Record<string, unknown> => !!x) : []);
  const open = strict(read);
  const out: RowResult[] = [];
  const refuse = (kind: Kind, id: string, reason: string) => out.push({ kind, id, kept: false, reason });

  for (const id of plan.quotes) {
    const row = data.political.find((x) => x.id === id) as Row | undefined;
    const got = list('quotes').find((x) => x.id === id);
    if (!row || !got) { refuse('quotes', id, row ? 'not found by the session' : 'the row is gone'); continue; }
    const next: Row = { ...row, quote: str(got.quote), quoteSource: got.source };
    const [o] = await settleRow('political', plan.slug, next, row, open);
    const tier = (next.quoteSource as { tier?: number } | undefined)?.tier ?? 4;
    if (!o?.kept || tier > 3) { refuse('quotes', id, o?.reason ?? (o ? 'tier 4' : 'unchanged')); continue; }
    Object.assign(row, { quote: next.quote, quoteSource: next.quoteSource });
    out.push({ kind: 'quotes', id, kept: true });
  }

  for (const id of plan.claims) {
    const row = data.claims.find((x) => x.id === id) as (Row & { question: string }) | undefined;
    const got = list('claims').find((x) => x.id === id);
    if (!row || !got) { refuse('claims', id, row ? 'not found by the session' : 'the row is gone'); continue; }
    const next: Row = { ...row, sources: Array.isArray(got.sources) ? got.sources.slice(0, 3) : [] };
    const results = await settleRow('claims', plan.slug, next, row, open);
    const good: unknown[] = [];
    let why = results.find((o) => !o.kept)?.reason ?? 'no source left';
    for (const s of (next.sources as { url: string; tier: number }[] | undefined) ?? []) {
      if (s.tier > 3) { why = 'tier 4'; continue; }
      if (aboutClaim(row.question, (await open(s.url)).text)) good.push(s);
      else why = `${s.url} is about something else`;
    }
    if (!good.length) { refuse('claims', id, why); continue; }
    row.sources = good;
    out.push({ kind: 'claims', id, kept: true });
  }

  for (const id of plan.curves) {
    const row = data.econ.find((x) => x.id === id) as (Row & { value: string }) | undefined;
    const got = list('curves').find((x) => x.id === id);
    if (!row || !got) { refuse('curves', id, row ? 'not found by the session' : 'the row is gone'); continue; }
    const value = str(got.value);
    if (!value || value.length > 40) { refuse('curves', id, 'no usable value'); continue; }
    if (unitOf(value) !== unitOf(row.value)) { refuse('curves', id, `the card counts in "${unitOf(row.value)}", the curve in "${unitOf(value)}"`); continue; }
    const next: Row = { ...row, value, series: got.series, seriesSource: got.source };
    const [o] = await settleRow('econ', plan.slug, next, row, open);
    const src = next.seriesSource as { name: string; tier: number } | undefined;
    if (!o?.kept || !src || src.tier > 3) { refuse('curves', id, o?.reason ?? 'tier 4'); continue; }
    const series = next.series as { date: string; value: number }[];
    const until = series[series.length - 1].date;
    Object.assign(row, { value, ...changeFrom(value, series), series, seriesSource: src, source: `${src.name} (${seriesDateLabel(until)})`, lastUpdated: today });
    out.push({ kind: 'curves', id, kept: true });
  }
  return out;
}
