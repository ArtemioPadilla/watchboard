/**
 * traffic-history-core.ts — the pure half of traffic-history.ts: one row per
 * closed UTC day with the site's visits by channel, for the history chart on
 * /metrics/.
 *
 * A visit is a PostHog session with at least one $pageview, counted on the
 * day of its first pageview — the same definition as traffic.ts, whose
 * channel classifier and bot filter this file reuses, so the chart and the
 * Traffic panel cannot disagree.
 */
import { ENTRY_FIELDS, classifyChannel, isBotSession, type ChannelGroup } from './traffic-core';

const DAY = 86_400_000;
export const MAX_ROWS = 50_000;
/** Closed days re-read on a normal run; a rebuild re-reads everything. */
export const REFRESH_DAYS = 14;
/** Days per query on a rebuild, so no query comes near MAX_ROWS. */
export const CHUNK_DAYS = 31;

export const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);
export const startOfDay = (d: Date) => Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
const dayMs = (day: string) => Date.parse(`${day}T00:00:00Z`);

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
function t(day: string): string {
  if (!DATE_RE.test(day)) throw new Error(`bad day literal: ${day}`);
  return `toDateTime('${day} 00:00:00')`;
}
const str = (expr: string) => `ifNull(toString(${expr}), '')`;

export interface Range { from: string; to: string }

/** Split [from, to) into ranges of at most CHUNK_DAYS days. */
export function chunks(from: string, to: string, size = CHUNK_DAYS): Range[] {
  const out: Range[] = [];
  for (let a = dayMs(from); a < dayMs(to); a += size * DAY) out.push({ from: isoDay(a), to: isoDay(Math.min(a + size * DAY, dayMs(to))) });
  return out;
}

/** The site went live on this day (SITE_LAUNCH_DAY in event-page.ts); an older timestamp is a visitor's wrong clock. */
export const LAUNCH_DAY = '2026-03-01';

/** The earliest day PostHog still holds a pageview for. */
export const firstDayQuery = `SELECT toString(toDate(min(timestamp))), count() FROM events WHERE event = '$pageview' AND timestamp >= ${t(LAUNCH_DAY)} LIMIT 1`;

/**
 * One row per session of the range. It reads one day before `from`: a session
 * that began on that day and crossed midnight belongs to it, and without the
 * lead-in it would be counted again on the range's first day.
 */
export function sessionsQuery(r: Range): string {
  const e = ENTRY_FIELDS.session;
  const pv = "event = '$pageview'";
  const first = (prop: string) => `argMin(${str(`properties.${prop}`)}, timestamp)`;
  return [
    'SELECT',
    `  toString(toDate(minIf(timestamp, ${pv}))) AS day,`,
    `  any(${str(e.referringDomain)}) AS referring_domain,`,
    `  any(${str(e.utmSource)}) AS utm_source,`,
    `  any(${str(e.utmMedium)}) AS utm_medium,`,
    `  countIf(${pv}) AS pageviews,`,
    "  countIf(event IN ('$autocapture', '$rageclick')) AS clicks,",
    `  max(ifNull(toFloat(${str('properties.$prev_pageview_max_scroll_percentage')}), 0)) AS scroll,`,
    "  dateDiff('second', min(timestamp), max(timestamp)) AS seconds,",
    `  ${first('$device_type')} AS device,`,
    `  ${first('$geoip_country_code')} AS country,`,
    `  ${first('$browser')} AS browser,`,
    `  ${first('$raw_user_agent')} AS ua`,
    'FROM events',
    `WHERE event IN ('$pageview', '$pageleave', '$autocapture', '$rageclick') AND timestamp >= ${t(isoDay(dayMs(r.from) - DAY))} AND timestamp < ${t(r.to)} AND ${str('$session_id')} != ''`,
    'GROUP BY $session_id',
    `HAVING countIf(${pv}) > 0`,
    `LIMIT ${MAX_ROWS}`,
  ].join('\n');
}

export interface Visit {
  day: string;
  channel: ChannelGroup;
  pageviews: number;
  clicks: number;
  /** Deepest scroll, 0–1; 0 when the page was never left through a tracked event. */
  scroll: number;
  seconds: number;
  device: string;
  country: string;
}

/** Rows → visits: declared bots out, sessions that began before the range out. */
export function parseVisits(rows: readonly unknown[][], r: Range): Visit[] {
  const s = (v: unknown) => (v == null ? '' : String(v));
  return rows
    .filter((x) => s(x[0]) >= r.from && s(x[0]) < r.to)
    .filter((x) => !isBotSession({ browser: s(x[10]), userAgent: s(x[11]), pageviews: Number(x[4]) || 0 }))
    .map((x) => ({
      day: s(x[0]),
      channel: classifyChannel(s(x[1]), s(x[2]), s(x[3])).group,
      pageviews: Number(x[4]) || 0,
      clicks: Number(x[5]) || 0,
      scroll: Number(x[6]) || 0,
      seconds: Number(x[7]) || 0,
      device: s(x[8]),
      country: s(x[9]),
    }));
}

export interface HistoryDay {
  date: string;
  visits: number;
  pageviews: number;
  /** Visits by channel group; they add up to `visits`. */
  channels: Partial<Record<ChannelGroup, number>>;
}

export interface TrafficHistoryFile {
  version: 1;
  updatedAt: string;
  /** First day PostHog had data for when the file was built; days before it are not measured. */
  firstDay: string;
  days: HistoryDay[];
  notes: string[];
}

/** One row per day of the range, a real 0 included: inside the measured range, no visits is a measurement. */
export function toDays(visits: readonly Visit[], r: Range): HistoryDay[] {
  const by = new Map<string, HistoryDay>();
  for (let a = dayMs(r.from); a < dayMs(r.to); a += DAY) by.set(isoDay(a), { date: isoDay(a), visits: 0, pageviews: 0, channels: {} });
  for (const v of visits) {
    const d = by.get(v.day);
    if (!d) continue;
    d.visits++;
    d.pageviews += v.pageviews;
    d.channels[v.channel] = (d.channels[v.channel] ?? 0) + 1;
  }
  return [...by.values()];
}

/**
 * Fresh days replace archived ones unless they hold fewer visits: a closed day
 * can only lose sessions because PostHog dropped them, so the archive wins and
 * the day is reported in `kept`.
 */
export function mergeDays(prev: readonly HistoryDay[], fresh: readonly HistoryDay[]): { days: HistoryDay[]; kept: string[] } {
  const by = new Map(prev.map((d) => [d.date, d]));
  const kept: string[] = [];
  for (const d of fresh) {
    const old = by.get(d.date);
    if (old && old.visits > d.visits) { kept.push(d.date); continue; }
    by.set(d.date, d);
  }
  return { days: [...by.values()].sort((a, b) => (a.date < b.date ? -1 : 1)), kept };
}

/** What to read: everything on a rebuild, else the last REFRESH_DAYS closed days plus any gap since the file's last day. */
export function rangeToRead(prev: TrafficHistoryFile | null, firstDay: string, now: Date, rebuild: boolean): Range {
  const to = isoDay(startOfDay(now));
  if (!prev || rebuild || prev.days.length === 0) return { from: firstDay, to };
  const recent = isoDay(startOfDay(now) - REFRESH_DAYS * DAY);
  const last = prev.days[prev.days.length - 1].date;
  const from = last < recent ? last : recent;
  return { from: from < firstDay ? firstDay : from, to };
}

// ── Behaviour profile (log only) ─────────────────────────────────────────

const pct = (n: number, total: number) => (total ? `${Math.round((100 * n) / total)}%` : '—');

/** Aggregate behaviour per group, to judge a rule for automated visits against real numbers. No per-visit data. */
export function profile(visits: readonly Visit[]): string[] {
  const groups = new Map<string, Visit[]>();
  const add = (k: string, v: Visit) => groups.set(k, [...(groups.get(k) ?? []), v]);
  for (const v of visits) {
    add(`channel ${v.channel}`, v);
    if (v.channel === 'direct') { add(`direct ${v.country || '??'}`, v); add(`direct ${v.device || '??'}`, v); }
    if (v.channel === 'search') add(`search ${v.device || '??'}`, v);
  }
  const line = ([k, g]: [string, Visit[]]) => {
    const n = g.length;
    const c = (f: (v: Visit) => boolean) => pct(g.filter(f).length, n).padStart(5);
    return `${k.padEnd(20)} ${String(n).padStart(6)} ${c((v) => v.pageviews === 1)} ${c((v) => v.clicks === 0)} ${c((v) => v.scroll === 0)} ${c((v) => v.seconds < 2)} ${c((v) => v.seconds < 10)} ${c((v) => v.seconds >= 30)} ${c((v) => v.pageviews === 1 && v.clicks === 0 && v.scroll === 0)} ${c((v) => v.pageviews === 1 && v.clicks === 0 && v.scroll === 0 && v.seconds < 10)}`;
  };
  return [
    `${'group'.padEnd(20)} visits  1page noclk noscr   <2s  <10s >=30s  inert inert<10s`,
    ...[...groups].filter(([, g]) => g.length >= 20).sort((a, b) => a[0].split(' ')[0].localeCompare(b[0].split(' ')[0]) || b[1].length - a[1].length).map(line),
  ];
}
