/**
 * figures.ts — what a figure of the data must look like, and which figures a
 * topic shows first. Pure.
 *
 * On 2026-12-24, 54 KPIs had no digit in their value ("Reinstated — prison
 * attack + convoy arson"), 105 ran past 40 characters, wheat cost "$716.00/bu"
 * (cents written as dollars) and México's economy opened with the peso of
 * August while its headline spoke of December. The rules here are the ones
 * validate-tracker-data.ts fails on and scripts/settle-figures.ts keeps every
 * night, so a broken row costs itself and never its topic's night.
 */
import type { CasualtyRow, EconItem, KpiItem } from './schemas';
import { classifySource } from './source-tiers';

/** A figure or a range and its unit; the rest goes in `source`, `delta` or `contestNote`. */
export const FIGURE_VALUE_MAX = 40;
export const FIGURE_LABEL_MAX = 60;

// ── What a figure must look like ──

/** First number of a display value ("~17.00 MXN" → 17, "$1.24B" → 1.24). */
export function firstNumber(text: string): number | null {
  const m = /\d[\d,]*(?:\.\d+)?/.exec(text);
  return m ? Number(m[0].replace(/,/g, '')) : null;
}

const SCALES: Record<string, number> = { k: 1e3, m: 1e6, million: 1e6, b: 1e9, bn: 1e9, billion: 1e9, t: 1e12, trillion: 1e12 };

/** The size of a display value, its scale counted ("~1.699M" → 1,699,000). */
export function magnitude(text: string): number | null {
  const m = /(\d[\d,]*(?:\.\d+)?)\s?(k|million|billion|trillion|bn|[mbt])?(?![a-z])/i.exec(text);
  return m ? Number(m[1].replace(/,/g, '')) * (SCALES[m[2]?.toLowerCase() ?? ''] ?? 1) : null;
}

const ISO_DAY = /(?<!\d)\d{4}-\d{2}-\d{2}(?!\d)/;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "since 2026-10-28" → "since Oct 28, 2026": no reader is shown an ISO date. */
export const withReaderDates = (text: string): string => text.replace(/(?<!\d)(\d{4})-(\d{2})-(\d{2})(?!\d)/g, (iso, y, m, d) => MONTHS[Number(m) - 1] ? `${MONTHS[Number(m) - 1]} ${Number(d)}, ${y}` : iso);

const A_DATE = new RegExp(`(?:\\b\\d{1,2} )?\\b(?:${MONTHS.join('|')})[a-z]*\\.?(?: \\d{1,2}(?:\\s?[-–]\\s?\\d{1,2})?)?\\b(?:,? \\d{4})?|\\b(?:19|20)\\d{2}\\b`, 'g');

/** "Signed Dec 4, 2025": words and a date are an event. A date alone ("Summer 2026", "2033") is what a deadline card shows. */
function onlyDated(value: string): boolean {
  const rest = value.replace(A_DATE, '');
  return rest !== value && !/\d/.test(rest) && /[a-z]{3,}/i.test(rest.replace(/\b(?:early|mid|late|end|summer|spring|winter|autumn|fall|before|after|from|target|and|the)\b/gi, ''));
}

/** Cents written as dollars: the value is a hundred times the same figure in its own note, or a hundredth of it. */
function hundredfold(value: string, note: string | undefined): boolean {
  const own = firstNumber(value);
  if (!own || !note || !/[$€£¥₱]/.test(value) || /[BMT]\b|illion/.test(value)) return false;
  return [...note.matchAll(/\d[\d,]*\.\d+/g)].some((m) => {
    const n = Number(m[0].replace(/,/g, ''));
    return n > 0 && (Math.abs(own / n - 100) < 0.5 || Math.abs(n / own - 100) < 0.5);
  });
}

type FigureRow = Pick<KpiItem, 'label' | 'value'> & Partial<Pick<KpiItem, 'delta' | 'deltaNote' | 'deltaDetail' | 'dayCounter' | 'trend'>> & Partial<Pick<EconItem, 'change'>>;

/** Why a KPI or an economy row is not a figure a reader can take at a glance; null when it is. */
export function figureProblem(row: FigureRow): string | null {
  const value = row.value.trim();
  const change = row.delta ?? row.change;
  if (!row.dayCounter && (!/\d/.test(value) || onlyDated(value))) return `value "${value}" has no figure: a status is an event, not a figure`;
  if (value.length > FIGURE_VALUE_MAX) return `value has ${value.length} characters (max ${FIGURE_VALUE_MAX}): a figure or a range and its unit; the rest goes in source, delta or contestNote`;
  if (row.label.length > FIGURE_LABEL_MAX) return `label has ${row.label.length} characters (max ${FIGURE_LABEL_MAX}): what is measured, not the news about it`;
  if ([value, row.label, change, row.deltaDetail?.period].some((t) => t && ISO_DAY.test(t))) return 'a date is written as YYYY-MM-DD: write "Dec 24, 2026"';
  if (hundredfold(value, change) || hundredfold(value, row.deltaNote)) return `value "${value}" is a hundred times (or a hundredth of) the same figure in its own note`;
  const d = row.deltaDetail;
  if (d && ((d.direction === 'up' && d.value < 0) || (d.direction === 'down' && d.value > 0))) return `deltaDetail says "${d.direction}" with a change of ${d.value}`;
  if (d && ((d.value > 0 && row.trend === 'down') || (d.value < 0 && row.trend === 'up'))) return `trend "${row.trend}" contradicts a change of ${d.value}`;
  return null;
}

/** "~7,039+" is a floor, not an estimate as well; "$245B USD" names its currency twice. */
export const tidyValue = (value: string): string => value
  .replace(/^≈\s?/, '~')
  .replace(/^~\s?(?=[^;/–-]*\d[\d,.]*\s?(?:[KMBT]|million|billion|trillion)?\+)/, '')
  .replace(/^(-?~?\$[^;/]*) USD$/, '$1');

/**
 * The same row with what has one possible reading put right: dates for a
 * reader, a change that agrees with its direction. The rest is a person's or
 * an agent's to write again.
 */
export function tidyFigure<R extends FigureRow>(row: R): R {
  const next: R = { ...row, value: tidyValue(withReaderDates(row.value)), label: withReaderDates(row.label) };
  // "0" under a figure that did not move says nothing.
  if (next.delta && /^[+±]?0\s?%?$/.test(next.delta)) delete next.delta;
  if (next.delta) next.delta = withReaderDates(next.delta);
  if (next.change) next.change = withReaderDates(next.change);
  if (next.deltaDetail) {
    const d = { ...next.deltaDetail, period: withReaderDates(next.deltaDetail.period) };
    // "3.6, down" is a fall of 3.6; "-3.6, up" says two things.
    if (d.direction === 'down' && d.value > 0) d.value = -d.value;
    if (d.direction === 'up' && d.value < 0) delete next.deltaDetail;
    else next.deltaDetail = d;
    if (next.deltaDetail && ((d.value > 0 && next.trend === 'down') || (d.value < 0 && next.trend === 'up'))) next.trend = d.value > 0 ? 'up' : 'down';
  }
  return next;
}

// ── One measure, one figure ──

const FILLER = new Set('a an and the of in on for per to by with as at since rate annual yearly est estimated estimate current index level price value number real full year'.split(' '));

/**
 * What a label measures, whatever its period and its wording: "Annual CPI
 * Inflation (Aug 2026)" → "cpi inflation". Two rows of one page with the same
 * key are the same figure twice: on 2026-12-24 the Fed's rate was 4.00–4.25% in
 * "The figures" and 3.50–3.75% in "Economy", two screens below.
 */
export function measureKey(label: string): string {
  const words = label.toLowerCase().replace(/\([^)]*\)/g, ' ').replace(/[^\p{L}\d%&]+/gu, ' ').split(' ')
    .filter((w) => w && !FILLER.has(w) && !/^(?:\d+|q[1-4]|h[12]|fy\d*|jan|feb|mar|apr|may|jun|jul|aug|sept?|oct|nov|dec|january|february|march|april|june|july|august|september|october|november|december)$/.test(w));
  return [...new Set(words.map((w) => w.replace(/(?<=\w{3})s$/, '')))].sort().join(' ');
}

/** Two labels that measure the same thing, in values of the same kind (a share is not an amount). */
export function sameMeasure(a: { label: string; value: string }, b: { label: string; value: string }): boolean {
  const key = measureKey(a.label);
  return key !== '' && key === measureKey(b.label) && /\d\s?%/.test(a.value) === /\d\s?%/.test(b.value);
}

// ── What a topic shows first ──

/** A figure nobody checked in this time is an earlier one: it says what was, not what is. */
export const EARLIER_DAYS = 90;
/** A price that moves every day is old much sooner. */
export const EARLIER_PRICE_DAYS = 30;
const PRICE = /\b(?:brent|wti|crude oil|oil price|s&p 500|dow jones|nasdaq|nikkei|sensex|cac 40|tsx|stock (?:index|price)|vix|gold spot|exchange rate|treasury|bond yield|gas(?:oline)? price|diesel|(?:cocoa|copper|lithium|cobalt|coffee|wheat|lng)\b.*\bprice|futures|usd\/[a-z]{3}|[a-z]{3}\/usd|peso|yen \/|vs\.? usd)\b/i;

interface Dated { lastUpdated?: string; static?: boolean; dayCounter?: unknown }

/** Is this figure of a followed topic too old to stand among the current ones? A closed fact never is. */
export function isEarlier(row: Dated, label: string, now: Date): boolean {
  if (row.static || row.dayCounter) return false;
  const at = Date.parse(row.lastUpdated ?? '');
  if (Number.isNaN(at)) return false;
  return (now.getTime() - at) / 86_400_000 > (PRICE.test(label) ? EARLIER_PRICE_DAYS : EARLIER_DAYS);
}

export interface SplitFigures<T> { current: T[]; earlier: T[] }

/**
 * What moves first, in the order its editors gave it, then the facts that no
 * longer change; the earlier figures apart. A topic that ended keeps its
 * order: its figures do not age.
 */
export function splitFigures<T extends Dated>(rows: readonly T[], labelOf: (row: T) => string, now: Date, open: boolean): SplitFigures<T> {
  if (!open) return { current: [...rows], earlier: [] };
  const earlier = rows.filter((r) => isEarlier(r, labelOf(r), now));
  const rest = rows.filter((r) => !earlier.includes(r));
  return { current: [...rest.filter((r) => !r.static), ...rest.filter((r) => r.static)], earlier };
}

/** The KPIs with the ones to show first in front, for whatever takes the first few (cards, embeds, the globe, the API). */
export function kpisInOrder(kpis: readonly KpiItem[], now: Date, open: boolean): KpiItem[] {
  const { current, earlier } = splitFigures(kpis, (k) => k.label, now, open);
  return [...current, ...earlier];
}

// ── The change a card shows ──

/** "+0.25 pp since Dec 10, 2026": the unit is the value's own, when it has one. */
export function changeText(kpi: Pick<KpiItem, 'value' | 'deltaDetail'>, numberLocale = 'en-US'): string {
  const d = kpi.deltaDetail;
  if (!d || d.value === 0) return '';
  const scale = /\d\s?(million|billion|trillion|[MBT])\b/i.exec(kpi.value)?.[1] ?? '';
  const size = firstNumber(kpi.value) ?? 0;
  // A period with its own unit in brackets ("since Oct (thousand b/d)") already says it.
  const unit = /\(|%/.test(d.period) || Math.abs(d.value) > size ? '' : /\d\s?%/.test(kpi.value) ? ' pp' : scale.length === 1 ? scale : scale ? ` ${scale.toLowerCase()}` : '';
  const amount = `${d.value > 0 && d.direction !== 'down' ? '+' : ''}${d.value.toLocaleString(numberLocale)}${unit}`;
  const period = withReaderDates(d.period);
  return `${amount}${/^(?:since|vs|from|on|in|desde|frente|depuis|par|au|en|em)\b/i.test(period) ? ' ' : ', '}${period}`;
}

// ── Human toll ──

const NOT_HURT = /\b(?:displac|refugee|missing|arrest|detain|tortur|imprison|exiled|captured|evacu|abduct|kidnap|surviv|enslav|disappear|expos|accident|people reached|famil(?:y|ies)|tanks?|armou?red|homes?|roads?|animals?|economic|famine|(?:suspected|confirmed|probable|pending|documented|total|mismatch|sheet)? ?cases?\b)/i;
const HURT = /\b(?:injur|wound|hospital|burn|hurt)/i;

/**
 * The "injured" cell and what it holds that is no injury. Colombia's 7.7
 * million displaced and Ukraine's "13,931+ tanks" stood under "Injured": they
 * go to the row's note.
 */
export function splitInjured(cell: string): { injured: string; other: string } {
  const text = cell.replace(/^N\/A \((.+)\)$/i, '$1');
  const parts = text.split(/;\s*/);
  const other = parts.filter((p) => NOT_HURT.test(p) && !HURT.test(p));
  if (other.length === 0) return { injured: cell, other: '' };
  const injured = parts.filter((p) => !other.includes(p)).join('; ');
  return { injured: injured || 'N/A', other: other.join('; ').replace(/^unknown\s*(?:[—,]\s*|\((.+)\)$)/i, '$1') };
}

// ── Sources ──

const WIKI = /\bwiki(?:pedia|media|data)?\b/i;

/** Does a KPI or an economy row rest on a wiki or a post? The page then says "tier 4", as a casualty row does. */
export const weakSource = (row: { source: string; sourceUrl?: string }): boolean => WIKI.test(row.source) || ['reference', 'social'].includes(classifySource({ name: row.source, url: row.sourceUrl }).kind);

/** A casualty row that cites a wiki is unverified, whoever else it names: the figure is the wiki's. */
export const casualtyTier = (row: Pick<CasualtyRow, 'source' | 'tier'>): CasualtyRow['tier'] => (row.tier !== 'all' && row.tier < 4 && WIKI.test(row.source) ? 4 : row.tier);
