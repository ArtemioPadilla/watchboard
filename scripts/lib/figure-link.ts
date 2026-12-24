/**
 * figure-link.ts — is this the page a figure came from? (plan 2.3)
 *
 * Pure rules for scripts/settle-evidence.ts (what a run writes) and
 * scripts/link-figure-sources.ts (the figures that had only a name). A figure
 * is looked for as a number, not as a string: "~2.4 million" is on a page that
 * prints 2,412,000. The candidates come from the topic itself: an event that
 * cites the source the figure names and tells the same number.
 */
import { isPublisherNamed } from '../../src/lib/figure-source';
import { classifySource } from '../../src/lib/source-tiers';
import { dataDate } from '../../src/lib/figure-date';
import { plainWords, type Verdict } from './evidence-check';

const SCALE: Record<string, number> = {
  k: 1e3, thousand: 1e3, mil: 1e3, m: 1e6, mn: 1e6, million: 1e6, millones: 1e6, millon: 1e6, 'millón': 1e6, milhões: 1e6, millions: 1e6,
  b: 1e9, bn: 1e9, billion: 1e9, t: 1e12, tn: 1e12, trillion: 1e12,
};
const UNITS = Object.keys(SCALE).sort((a, b) => b.length - a.length).join('|');
const NUMBER = new RegExp(`(?<![\\p{L}\\p{N}.,])(\\d{1,3}(?:[,.\\u00a0 ]\\d{3})+|\\d+)(?:([.,])(\\d+))?\\+?\\s?(%|percent\\b|per cent\\b|por ciento\\b|(?:${UNITS})(?![\\p{L}]))?`, 'giu');
const DATES = /\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+\d{1,2}(?:[–-]\d{1,2})?(?:,?\s+\d{4})?\b|\b\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?(?:\s+\d{4})?\b|\b\d{4}-\d{2}-\d{2}\b/g;

export interface Figure { /** Where it is in the text. */ at: number; n: number; /** Half the last digit printed: 2.4 million stands for 2.35 to 2.45. */ slack: number; pct: boolean; year: boolean }

export function figuresIn(text: string): Figure[] {
  const out: Figure[] = [];
  // Same length: the figure's place is looked up in the text itself.
  for (const m of text.replace(DATES, (d) => ';'.padEnd(d.length)).matchAll(NUMBER)) {
    const unit = (m[4] ?? '').toLowerCase();
    const pct = /%|cent|ciento/.test(unit);
    const scale = SCALE[unit] ?? 1;
    const whole = m[1].replace(/\D/g, '');
    const n = Number(m[3] ? `${whole}.${m[3]}` : whole) * scale;
    if (!Number.isFinite(n)) continue;
    out.push({ at: m.index, n, slack: scale > 1 ? (scale * 10 ** -(m[3]?.length ?? 0)) / 2 : 0, pct, year: !unit && !m[3] && /^(?:1[5-9]|20)\d\d$/.test(m[1]) });
    // "1.234" is a thousand in half the world and one and a bit in the other.
    if (!m[3] && /^\d{1,3}[.]\d{3}$/.test(m[1])) out.push({ at: m.index, n: Number(m[1]) * scale, slack: 0, pct, year: false });
  }
  return out;
}

const same = (a: Figure, b: Figure): boolean => a.pct === b.pct && Math.abs(a.n - b.n) <= Math.max(a.slack, b.slack) + Math.abs(a.n) * 1e-9;

/** The figures a card shows (a range has two), without the note in brackets. */
export function cardFigures(value: string): Figure[] {
  const v = value.replace(/\([^)]*\)/g, ' ');
  const all = figuresIn(v);
  const range = /\d\s*(?:–|-|to)\s*[$€£]?\d/.test(v);
  return all.filter((f) => !f.year).slice(0, range ? 2 : 1);
}

/** 3,586 is on no other page by accident; 8, 50 % or 15,000 is. */
const distinct = (f: Figure): boolean => f.n >= 1000 && f.n % 1000 !== 0 && f.slack === 0;
const NEAR = 220;

/** @param label what the card counts: a figure any page may print has to have a word of it close by. */
export function saysFigure(value: string, text: string, label?: string): boolean {
  const want = cardFigures(value);
  if (!want.length) return false;
  const have = figuresIn(text).filter((h) => label === undefined || distinct(h) || aboutLabel(label, text.slice(Math.max(0, h.at - NEAR), h.at + NEAR)) > (h.n < 100 && !h.pct ? 0.33 : 0));
  // The unit of a range is written once: "3.75–4.00%".
  const pct = want.at(-1)!.pct;
  return want.every((w) => have.some((h) => same({ ...w, pct }, h) || (want.length > 1 && same({ ...w, pct: false }, h))));
}

const COMMON = new Set('about after also and are been before between estimated figure from have into least more most number over part rate reported since than that the their this through total under until were what when which with year'.split(' '));
const significant = (s: string): string[] => [...new Set(plainWords(s).split(' ').filter((w) => w.length >= 4 && !COMMON.has(w) && !/^\d+$/.test(w)))];

/** The label's words that say something, and how many of them the text has, by stem. */
export function sharedWords(label: string, text: string): { hit: number; of: number } {
  const words = significant(label);
  const t = ` ${plainWords(text)}`;
  return { hit: words.filter((w) => t.includes(` ${w.slice(0, Math.max(4, w.length - 2))}`)).length, of: words.length };
}

export function aboutLabel(label: string, text: string): number {
  const { hit, of } = sharedWords(label, text);
  return of ? hit / of : 0;
}

export interface Candidate {
  url: string;
  /** The event's own title says the number: enough for a page that refuses robots. */
  told: boolean;
}

export interface FigureRow { id: string; label: string; value: string; source: string; sourceUrl?: string; lastUpdated?: string }

/** A page worth linking: tier 1-3 by the table, an article or a series and not a front page. */
export function usablePage(url: string): Verdict {
  if (!/^https?:\/\/\S+$/i.test(url)) return { ok: false, reason: 'not an http(s) address' };
  if (classifySource({ url }).bestTier > 3) return { ok: false, reason: 'an aggregator, a wiki or a social network is no source' };
  const u = new URL(url);
  if (u.pathname.replace(/\/+$/, '') === '' && !u.search && !u.hash) return { ok: false, reason: 'a front page says nothing' };
  return { ok: true };
}

/** A page with less text than this was not read: it is drawn by a script, or it is a PDF. */
const READ_WHOLE = 1500;

/**
 * Does what was read at the address back the figure? The page prints the
 * number; or it is of the source the figure names and could not be read (many
 * official series are drawn by scripts, and paywalls refuse robots). A page
 * found through an event (`from`) and not proposed by who read it has to show more.
 */
export function checkFigurePage(row: FigureRow, url: string, page: { status: number; text: string }, from?: Candidate): Verdict {
  const usable = usablePage(url);
  if (!usable.ok) return usable;
  const named = isPublisherNamed(url, row.source);
  const refused = page.status === 401 || page.status === 403 || page.status === 429;
  if (refused) return named && (!from || from.told) ? { ok: true } : { ok: false, reason: `the page could not be read (HTTP ${page.status}) and is not of the source named` };
  if (page.status < 200 || page.status >= 300) return { ok: false, reason: `the page could not be read (HTTP ${page.status})` };
  if (!cardFigures(row.value).length) return named || aboutLabel(row.label, page.text) >= 0.6 ? { ok: true } : { ok: false, reason: 'the page is about something else' };
  if (saysFigure(row.value, page.text, from && row.label)) return { ok: true };
  // Read whole and the number is not there: the figure came from somewhere else.
  if (named && !from && page.text.length < READ_WHOLE) return { ok: true };
  return { ok: false, reason: 'the page does not print the figure' };
}

/** An article, a release or a table, not the list of them: the address has a number or a title in it. */
export const isOnePage = (url: string): boolean => /\d{4,}|[^/]{22,}|\.pdf\b/i.test(new URL(url).pathname) || /\d{3,}/.test(new URL(url).search);

export interface CitingEvent { id: string; day: string; title: string; detail: string; sources: { name: string; url?: string }[] }

const DAY = 86_400_000;
const apart = (a: string, b: string): number => Math.abs(Date.parse(a) - Date.parse(b)) / DAY;

/**
 * Addresses of the topic's own events that may be the figure's page, best
 * first: the event tells the same number about the same thing and cites a page
 * of the source the figure names, near the day the source line gives.
 */
export function linkCandidates(row: FigureRow, events: readonly CitingEvent[]): Candidate[] {
  const figures = cardFigures(row.value);
  if (!figures.length || !row.source) return [];
  const cited = dataDate(row.source, row.lastUpdated);
  // "7" or "2" is in half of the events: a small count has to be about the same thing, word by word.
  const bar = figures.every((f) => f.n < 100 && !f.pct) ? 0.75 : figures.every(distinct) ? 0.3 : 0.5;
  const found: (Candidate & { score: number })[] = [];
  for (const e of events) {
    if (row.lastUpdated && e.day > new Date(Date.parse(row.lastUpdated.slice(0, 10)) + DAY).toISOString().slice(0, 10)) continue;
    const near = cited ? apart(cited.length === 7 ? `${cited}-15` : cited, e.day) : row.lastUpdated ? apart(row.lastUpdated.slice(0, 10), e.day) : 400;
    if (cited && near > (cited.length === 7 ? 46 : 10)) continue;
    const text = `${e.title}. ${e.detail}`;
    const about = aboutLabel(row.label, text);
    if (about < bar || !saysFigure(row.value, text)) continue;
    for (const s of e.sources) {
      // A live page says another number by tomorrow.
      if (!s.url || /live-?(?:blog|updates|news)|\/live\//i.test(s.url) || !usablePage(s.url).ok || !isOnePage(s.url) || !isPublisherNamed(s.url, row.source)) continue;
      found.push({ url: s.url, told: saysFigure(row.value, e.title), score: about - near / 1000 });
    }
  }
  return found.sort((a, b) => b.score - a.score).filter((f, i, all) => all.findIndex((x) => x.url === f.url) === i).map(({ url, told }) => ({ url, told }));
}

export const FIGURE_FILES = ['kpis.json', 'econ.json', 'casualties.json'] as const;
export type FigureFile = (typeof FIGURE_FILES)[number];

/** The same five fields out of the three files. */
export function figureRow(file: FigureFile, r: Record<string, unknown>): FigureRow {
  const s = (k: string): string => (typeof r[k] === 'string' ? (r[k] as string) : '');
  const cas = file === 'casualties.json';
  const killed = s('killed');
  return {
    id: s('id'),
    label: cas ? s('category') : s('label'),
    value: cas ? (cardFigures(killed).some((f) => f.n > 0) ? killed : s('injured')) : s('value'),
    source: s('source'),
    ...(s('sourceUrl') ? { sourceUrl: s('sourceUrl') } : {}),
    ...(s('lastUpdated') ? { lastUpdated: s('lastUpdated') } : {}),
  };
}

