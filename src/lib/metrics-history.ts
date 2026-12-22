/**
 * metrics-history.ts — what the history charts on /metrics/ draw (pure).
 * Reads traffic-history.json (scripts/metrics/traffic-history.ts) and the
 * `history` of social-engagement.json. A period nobody measured is null and
 * drawn as a gap; 0 means measured and none.
 */

export type HistoryRange = '30d' | '90d' | 'all';

export interface HistoryDayLite {
  date: string;
  visits: number;
  pageviews: number;
  channels: Record<string, number>;
  /** Visits by channel that behaved like a program; included in `channels`. */
  automated?: Record<string, number>;
}
/** Who read and what, last 30 closed days (scripts/metrics/readers.ts). */
export interface ReadersLite {
  from: string;
  /** Exclusive. */
  to: string;
  rule: string;
  visits: number;
  automated: number;
  read: number;
  returning: { days: number; people: number; back: number }[];
  countries?: { country: string; visits: number; automated: number; read: number }[];
  topics: { slug: string; visits: number; read: number }[];
}
export interface TrafficHistoryLite { updatedAt: string; firstDay: string; automatedRule?: string; days: HistoryDayLite[]; readers?: ReadersLite; notes?: string[] }

const isObj = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === 'object';
export function parseTrafficHistory(v: unknown): TrafficHistoryLite | null {
  if (!isObj(v) || !Array.isArray(v.days) || v.days.length === 0 || typeof v.firstDay !== 'string') return null;
  return v.days.every((d) => isObj(d) && typeof d.date === 'string' && typeof d.visits === 'number' && isObj(d.channels)) ? (v as unknown as TrafficHistoryLite) : null;
}

/** Origins in stacking order, from the baseline up. Colour belongs to the origin, never to its rank. */
export const ORIGINS = [
  { key: 'search', label: 'Search engines', color: '#338ced', groups: ['search'] },
  { key: 'own', label: 'Our posts and feeds', color: '#e76624', groups: ['own'] },
  { key: 'social', label: 'Social networks', color: '#00a888', groups: ['social'] },
  { key: 'sites', label: 'Other sites and AI assistants', color: '#d28e05', groups: ['referral', 'campaign', 'ai'] },
  { key: 'direct', label: 'Direct or unknown', color: '#e24d8b', groups: ['direct', 'internal'] },
  { key: 'automated', label: 'Likely automated', color: '#6b7080', groups: [] },
] as const;
export type OriginKey = (typeof ORIGINS)[number]['key'];

export interface Period {
  /** First and last day, inclusive. */
  start: string;
  end: string;
  label: string;
  /** Days of the period that were measured; fewer than its length = partial. */
  measuredDays: number;
  partial: boolean;
}
export interface VisitBar extends Period { total: number; values: Record<OriginKey, number> }

const DAY = 86_400_000;
const ms = (d: string) => Date.parse(`${d}T00:00:00Z`);
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
export const mondayOfDay = (d: string) => iso(ms(d) - ((new Date(ms(d)).getUTCDay() + 6) % 7) * DAY);
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const shortDate = (d: string) => `${Number(d.slice(8))} ${MONTHS[Number(d.slice(5, 7)) - 1]}`;

function splitDay(d: HistoryDayLite): Record<OriginKey, number> {
  const out = Object.fromEntries(ORIGINS.map((o) => [o.key, 0])) as Record<OriginKey, number>;
  const originOf = new Map<string, OriginKey>(ORIGINS.flatMap((o) => o.groups.map((g) => [g as string, o.key] as const)));
  for (const [group, n] of Object.entries(d.channels)) {
    const auto = Math.min(d.automated?.[group] ?? 0, n);
    out.automated += auto;
    out[originOf.get(group) ?? 'sites'] += n - auto;
  }
  return out;
}

/** 30 days are drawn day by day; longer ranges week by week, Monday to Sunday. */
export function visitBars(days: readonly HistoryDayLite[], range: HistoryRange): VisitBar[] {
  if (days.length === 0) return [];
  const last = days[days.length - 1].date;
  const by = new Map(days.map((d) => [d.date, d]));
  const span = range === '30d' ? 1 : 7;
  let from = range === '30d' ? iso(ms(last) - 29 * DAY) : range === '90d' ? mondayOfDay(iso(ms(last) - 89 * DAY)) : mondayOfDay(days[0].date);
  if (range === '90d' && from < mondayOfDay(days[0].date)) from = mondayOfDay(days[0].date);
  const bars: VisitBar[] = [];
  for (let t = ms(from); t <= ms(last); t += span * DAY) {
    const values = Object.fromEntries(ORIGINS.map((o) => [o.key, 0])) as Record<OriginKey, number>;
    let total = 0;
    let measuredDays = 0;
    for (let k = 0; k < span; k++) {
      const d = by.get(iso(t + k * DAY));
      if (!d) continue;
      measuredDays++;
      total += d.visits;
      for (const [key, n] of Object.entries(splitDay(d)) as [OriginKey, number][]) values[key] += n;
    }
    const start = iso(t);
    bars.push({ start, end: iso(t + (span - 1) * DAY), label: span === 1 ? shortDate(start) : `Week of ${shortDate(start)}`, measuredDays, partial: measuredDays < span, total, values });
  }
  return bars;
}

export interface SocialWeekLite {
  week: string; start: string;
  bluesky: { posts: number; interactions: number; clicks: number | null } | null;
  telegram: { posts: number; clicks: number | null } | null;
}
export interface SocialBar extends Period { bluesky: number | null; telegram: number | null }
export type SocialMetric = 'posts' | 'interactions' | 'clicks';

/** `lastDay` = the last closed day: the week that holds it is partial unless it is a Sunday. */
export function socialBars(history: readonly SocialWeekLite[], metric: SocialMetric, range: HistoryRange, lastDay: string): SocialBar[] {
  const n = range === '30d' ? 5 : range === '90d' ? 13 : history.length;
  return history.slice(-n).map((w) => {
    const end = iso(ms(w.start) + 6 * DAY);
    const measuredDays = Math.max(0, Math.min(7, Math.round((ms(lastDay) - ms(w.start)) / DAY) + 1));
    return {
      start: w.start, end, label: `Week of ${shortDate(w.start)}`, measuredDays, partial: end > lastDay,
      bluesky: w.bluesky ? w.bluesky[metric] : null,
      telegram: metric === 'interactions' ? null : w.telegram ? w.telegram[metric] : null,
    };
  });
}

/** First week a channel has numbers for, when the range starts before it; null when the whole range is measured (or none of it). */
export function measuredFrom(bars: readonly SocialBar[], channel: 'bluesky' | 'telegram'): string | null {
  const i = bars.findIndex((b) => b[channel] != null);
  return i > 0 ? bars[i].start : null;
}

/** Round axis ticks: at most four steps above zero, the last one at or above the highest value. */
export function axisTicks(max: number): number[] {
  if (max <= 0) return [0, 1];
  const raw = max / 4;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const step = Math.max(1, [1, 2, 2.5, 5, 10].map((m) => m * pow).find((s) => s >= raw && Number.isInteger(s)) ?? Math.ceil(raw));
  const out = [0];
  while (out[out.length - 1] < max) out.push(out[out.length - 1] + step);
  return out;
}

export interface Annotation { date: string; label: string; charts: ('visits' | 'social')[] }
/** Our own changes that move these numbers without the audience having changed. */
export const ANNOTATIONS: Annotation[] = [
  { date: '2026-12-15', label: 'Bluesky started publishing by rules, without waiting for approval: more posts a week from here.', charts: ['social'] },
  { date: '2026-12-20', label: 'A first visit no longer loads the page twice. That lowers pageviews per visit, not visits.', charts: ['visits'] },
];

/** Index of the bar holding each annotation, for the numbered marks. */
export function placeAnnotations(bars: readonly Period[], chart: 'visits' | 'social'): { n: number; index: number; note: Annotation }[] {
  return ANNOTATIONS.filter((a) => a.charts.includes(chart))
    .map((note) => ({ note, index: bars.findIndex((b) => b.start <= note.date && note.date <= b.end) }))
    .filter((a) => a.index >= 0)
    .map((a, i) => ({ ...a, n: i + 1 }));
}
