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
import type { LostDay } from './traffic-history-health';
import type { ReadersBlock } from './readers';

const DAY = 86_400_000;
export const MAX_ROWS = 50_000;
/** Days per query, so no query comes near MAX_ROWS. */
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
    `  ${first('$device_type')} AS device,`,
    `  ${first('$browser')} AS browser,`,
    `  ${first('$raw_user_agent')} AS ua,`,
    `  ${first('$browser_version')} AS browser_version,`,
    `  ${first('$os')} AS os,`,
    `  ${first('$screen_width')} AS screen_width,`,
    `  ${first('$screen_height')} AS screen_height,`,
    `  ${first('$timezone')} AS timezone,`,
    '  toString(any(person_id)) AS person,',
    `  ${first('$geoip_country_code')} AS country,`,
    `  groupArray(${str('properties.$pathname')}) AS paths`,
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
  device: string;
  /** Browser with its major version, system, screen and time zone: what a fleet of identical machines shares. */
  setup: string;
  /** The browser's own random id; "" when there is none. Counted, never written. */
  person: string;
  country: string;
  /** Addresses the visit opened, each once. */
  paths: string[];
}

/** Rows → visits: declared bots out, sessions that began before the range out. */
export function parseVisits(rows: readonly unknown[][], r: Range): Visit[] {
  const s = (v: unknown) => (v == null ? '' : String(v));
  return rows
    .filter((x) => s(x[0]) >= r.from && s(x[0]) < r.to)
    .filter((x) => !isBotSession({ browser: s(x[8]), userAgent: s(x[9]), pageviews: Number(x[4]) || 0 }))
    .map((x) => ({
      day: s(x[0]),
      channel: classifyChannel(s(x[1]), s(x[2]), s(x[3])).group,
      pageviews: Number(x[4]) || 0,
      clicks: Number(x[5]) || 0,
      scroll: Number(x[6]) || 0,
      device: s(x[7]),
      setup: [s(x[8]), s(x[10]).split('.')[0], s(x[11]), `${s(x[12])}x${s(x[13])}`, s(x[14])].join('|'),
      person: s(x[15]),
      country: s(x[16]).toUpperCase(),
      paths: Array.isArray(x[17]) ? [...new Set(x[17].map(s).filter(Boolean))] : [],
    }));
}

export interface HistoryDay {
  date: string;
  visits: number;
  pageviews: number;
  /** Visits by channel group; they add up to `visits`. */
  channels: Partial<Record<ChannelGroup, number>>;
  /** Of those, the ones that behaved like a program (AUTOMATED_RULE). */
  automated?: Partial<Record<ChannelGroup, number>>;
}

export interface TrafficHistoryFile {
  version: 1;
  updatedAt: string;
  /** First day PostHog had data for when the file was built; days before it are not measured. */
  firstDay: string;
  /** What `automated` means, in words, for the chart. */
  automatedRule?: string;
  days: HistoryDay[];
  /** Who read and what, last 30 closed days (readers.ts). */
  readers?: ReadersBlock;
  /** Closed days PostHog returned with clearly fewer visits in the last run (traffic-history-health.ts). */
  lost?: LostDay[];
  notes: string[];
}

// ── Visits that look automated ───────────────────────────────────────────

/**
 * Doing nothing on one page is not proof: 13 % of the visits from LinkedIn and
 * X do the same. Doing nothing on a machine identical to ten or more others,
 * most of which did nothing either, is what a crawler fleet looks like.
 * Measured on 2026-12-22 over 6,067 visits since April: it marks 33 % of all,
 * 70 % of search visits (one Linux setup sends most of them with a Google
 * referrer) and none of the control group (isControl). Crawlers that scroll or click
 * are not caught, so the count is a lower bound.
 */
export const FLEET_MIN = 10;
export const FLEET_IDLE_SHARE = 0.65;
export const AUTOMATED_RULE = `one page, no clicks and no scrolling, from a group of ${FLEET_MIN} or more identical setups (browser version, system, screen and time zone) of which at least ${Math.round(FLEET_IDLE_SHARE * 100)} % did the same. Country is not used. Crawlers that scroll or click are not caught.`;

const idle = (v: Visit) => v.pageviews === 1 && v.clicks === 0 && v.scroll === 0;

/** The visits that behaved like a program. Give it every visit there is: a fleet only shows in the crowd. */
export function likelyAutomated(visits: readonly Visit[]): Set<Visit> {
  const setups = new Map<string, { n: number; idle: number }>();
  for (const v of visits) {
    const c = setups.get(v.setup) ?? { n: 0, idle: 0 };
    c.n++;
    if (idle(v)) c.idle++;
    setups.set(v.setup, c);
  }
  return new Set(visits.filter((v) => {
    const c = setups.get(v.setup)!;
    return idle(v) && c.n >= FLEET_MIN && c.idle / c.n >= FLEET_IDLE_SHARE;
  }));
}

/** Channels whose visits behave like people's: the rule must leave them alone. Desktop search is not one of them (see above). */
const isControl = (v: Visit) => ['social', 'ai', 'referral'].includes(v.channel) || (v.channel === 'search' && v.device === 'Mobile');
/** Above this share of CONTROL marked, the rule is catching people and has to be looked at. */
export const CONTROL_MAX_SHARE = 0.05;

/** Self-check for the log: how much of each channel the rule marked, and of the control group. */
export function automatedCheck(visits: readonly Visit[], automated: ReadonlySet<Visit>): { ok: boolean; line: string } {
  const share = (g: readonly Visit[]) => (g.length ? g.filter((v) => automated.has(v)).length / g.length : 0);
  const control = visits.filter(isControl);
  const channels = [...new Set(visits.map((v) => v.channel))].sort();
  const pct = (n: number) => `${(100 * n).toFixed(1)}%`;
  return {
    ok: share(control) <= CONTROL_MAX_SHARE,
    line: `likely automated: ${automated.size} of ${visits.length} (${pct(share(visits))}); control group ${pct(share(control))} of ${control.length}; ${channels.map((c) => `${c} ${pct(share(visits.filter((v) => v.channel === c)))}`).join(', ')}`,
  };
}

/** One row per day of the range, a real 0 included: inside the measured range, no visits is a measurement. */
export function toDays(visits: readonly Visit[], r: Range, automated: ReadonlySet<Visit> = new Set()): HistoryDay[] {
  const by = new Map<string, HistoryDay>();
  for (let a = dayMs(r.from); a < dayMs(r.to); a += DAY) by.set(isoDay(a), { date: isoDay(a), visits: 0, pageviews: 0, channels: {} });
  for (const v of visits) {
    const d = by.get(v.day);
    if (!d) continue;
    d.visits++;
    d.pageviews += v.pageviews;
    d.channels[v.channel] = (d.channels[v.channel] ?? 0) + 1;
    if (automated.has(v)) (d.automated ??= {})[v.channel] = (d.automated[v.channel] ?? 0) + 1;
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

// ── Monday line ──────────────────────────────────────────────────────────

/** Visits of the last four whole weeks (Monday to Sunday), without the likely automated ones. */
export function weeklyVisitsLine(file: TrafficHistoryFile | null, now: Date): string {
  if (!file?.days.length) return 'Visits by week: not collected yet.';
  const today = startOfDay(now);
  const monday = today - ((new Date(today).getUTCDay() + 6) % 7) * DAY;
  const by = new Map(file.days.map((d) => [d.date, d]));
  let automated = 0;
  const weeks = [4, 3, 2, 1].map((w) => {
    const days = Array.from({ length: 7 }, (_, i) => by.get(isoDay(monday - w * 7 * DAY + i * DAY)));
    if (days.some((d) => !d)) return null;
    const auto = days.map((d) => Object.values(d!.automated ?? {}).reduce((a, b) => a + b, 0)).reduce((a, b) => a + b, 0);
    automated += auto;
    return days.reduce((n, d) => n + d!.visits, 0) - auto;
  });
  const [, , before, last] = weeks;
  const change = before && last != null ? ` (${last >= before ? '+' : ''}${Math.round((100 * (last - before)) / before)}% on the week before)` : '';
  return `Visits by week, last four whole weeks: ${weeks.map((n) => n ?? '—').join(' → ')}${change}. Left out as likely automated: ${automated}.`;
}
