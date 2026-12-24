/**
 * Prices with their last 90 days, for the cards of `econ.json`
 * (scripts/kpi-data/, plan 9.1). A card a feed keeps is the feed's whole: the
 * figure, what it moved, its curve, its date and the page it links. Pure: the
 * CLI fetches. Every source answers without a key (checked 2026-12-24):
 *
 *   frankfurter  ECB reference exchange rates, a range of days
 *   eia-spot     EIA daily spot prices (RBRTE Brent, RWTC WTI), the table of
 *                its own page: one row a week, Monday to Friday
 *   treasury     US Treasury par yield curve, one XML a year
 *   coinbase     Coinbase Exchange daily candles, UTC days; today's is unfinished
 *
 * Not here: the LBMA gold price (its feed refuses programs) and the Bundesbank's
 * (ended in 1998). PAX Gold, a token redeemable for one ounce, stands in and its
 * card says so.
 */
import { EconItemSchema, type EconItem } from '../../src/lib/schemas';
import { formatValue, type ValueFormat } from './apply';
import { SourceError } from './sources';

export type SeriesSpec =
  | { type: 'frankfurter'; base: string; quote: string }
  | { type: 'eia-spot'; series: string }
  | { type: 'treasury'; field: string }
  | { type: 'coinbase'; product: string };

export interface SeriesMapping {
  tracker: string;
  econ: string;
  label: string;
  color: string;
  source: SeriesSpec;
  format: ValueFormat;
  /** A yield moves in percentage points, a price in per cent. */
  change?: 'percent' | 'points';
  /** Who publishes it, and the page a reader opens. */
  publisher: { name: string; url: string; tier: 1 | 2 | 3 };
  note?: string;
}

export interface Point { date: string; value: number }

export const SERIES_DAYS = 90;
const DAY = 86_400_000;
const back = (day: string, n: number): string => new Date(Date.parse(day) - n * DAY).toISOString().slice(0, 10);
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function seriesUrls(s: SeriesSpec, today: string): string[] {
  const enc = encodeURIComponent;
  const from = back(today, SERIES_DAYS);
  switch (s.type) {
    case 'frankfurter': return [`https://api.frankfurter.dev/v1/${from}..${today}?base=${enc(s.base)}&symbols=${enc(s.quote)}`];
    case 'eia-spot': return [`https://www.eia.gov/dnav/pet/hist/${enc(s.series)}D.htm`];
    case 'treasury': return [...new Set([from.slice(0, 4), today.slice(0, 4)])].map((y) => `https://home.treasury.gov/resource-center/data-chart-center/interest-rates/pages/xml?data=daily_treasury_yield_curve&field_tdr_date_value=${y}`);
    case 'coinbase': return [`https://api.exchange.coinbase.com/products/${enc(s.product)}/candles?granularity=86400`];
  }
}

function pointsOf(s: SeriesSpec, body: string, today: string): Point[] {
  switch (s.type) {
    case 'frankfurter': {
      const d = JSON.parse(body) as { rates?: Record<string, Record<string, number>> };
      return Object.entries(d.rates ?? {}).map(([date, r]) => ({ date, value: r[s.quote] }));
    }
    case 'eia-spot':
      return [...body.replace(/&nbsp;/g, ' ').matchAll(/<td class='B6'>\s*(\d{4}) ([A-Z][a-z]{2})-\s*(\d{1,2}) to [^<]*<\/td>((?:\s*<td class='B3'>[^<]*<\/td>){5})/g)].flatMap((row) => {
        const monday = Date.UTC(Number(row[1]), MONTHS.indexOf(row[2]), Number(row[3]));
        return [...row[4].matchAll(/<td class='B3'>([^<]*)</g)].flatMap((cell, i) => cell[1].trim() === '' ? [] : [{ date: new Date(monday + i * DAY).toISOString().slice(0, 10), value: Number(cell[1]) }]);
      });
    case 'treasury':
      return body.split('<m:properties>').slice(1).flatMap((p) => {
        const date = /<d:NEW_DATE[^>]*>(\d{4}-\d{2}-\d{2})/.exec(p)?.[1];
        const value = new RegExp(`<d:${s.field}(?: [^>]*)?>([\\d.]+)<`).exec(p)?.[1];
        return date && value ? [{ date, value: Number(value) }] : [];
      });
    case 'coinbase':
      return (JSON.parse(body) as number[][]).map((c) => ({ date: new Date(c[0] * 1000).toISOString().slice(0, 10), value: c[4] })).filter((p) => p.date < today);
  }
}

/** The days of the last SERIES_DAYS the source has, oldest first. Throws when it is not a curve up to about now. */
export function parseSeries(s: SeriesSpec, bodies: readonly string[], today: string): Point[] {
  let all: Point[];
  try { all = bodies.flatMap((b) => pointsOf(s, b, today)); } catch { throw new SourceError('not the expected format'); }
  const byDay = new Map(all.filter((p) => p.date >= back(today, SERIES_DAYS) && p.date <= today && Number.isFinite(p.value) && p.value > 0).map((p) => [p.date, p.value]));
  const points = [...byDay].map(([date, value]) => ({ date, value })).sort((a, b) => a.date.localeCompare(b.date));
  if (points.length < 20) throw new SourceError(`only ${points.length} days`);
  if (points.at(-1)!.date < back(today, 14)) throw new SourceError(`ends on ${points.at(-1)!.date}`);
  return points;
}

/** "+1.1% since Dec 21, +9.2% in 30 days, -23.1% in 90 days": what figure-es.ts can say in Spanish. */
export function changeText(points: readonly Point[], as: 'percent' | 'points' = 'percent'): string {
  const last = points.at(-1)!;
  const moved = (from: Point): string => {
    const n = (as === 'points' ? last.value - from.value : (last.value / from.value - 1) * 100).toFixed(as === 'points' ? 2 : 1);
    return `${Number(n) > 0 ? '+' : ''}${Number(n) === 0 ? n.replace('-', '') : n}${as === 'points' ? ' pp' : '%'}`;
  };
  const before = points.at(-2)!;
  const [, m, d] = before.date.split('-').map(Number);
  const month = points.findLast((p) => p.date <= back(last.date, 30)) ?? points[0];
  return `${moved(before)} since ${MONTHS[m - 1]} ${d}, ${moved(month)} in 30 days, ${moved(points[0])} in ${SERIES_DAYS} days`;
}

export function seriesCard(m: SeriesMapping, points: readonly Point[], today: string): EconItem {
  const last = points.at(-1)!;
  // As formatValue rounds, so the end of the curve is the card's figure.
  const round = (v: number): number => Number(v.toLocaleString('en-US', { maximumFractionDigits: m.format.decimals ?? 0, useGrouping: false }));
  return EconItemSchema.parse({
    id: m.econ, label: m.label, value: formatValue(last.value, m.format), change: changeText(points, m.change),
    direction: last.value >= points.at(-2)!.value ? 'up' : 'down',
    series: points.map((p) => ({ date: p.date, value: round(p.value) })), seriesSource: m.publisher,
    color: m.color, source: `${m.publisher.name}, ${last.date}`, lastUpdated: today,
  });
}

/** `econ.json` with the card put in its place, or at the end. */
export function withCard(rows: readonly EconItem[], card: EconItem): EconItem[] {
  return rows.some((r) => r.id === card.id) ? rows.map((r) => (r.id === card.id ? card : r)) : [...rows, card];
}
