/**
 * plan.ts — which headlines and which unsourced rows the daily sections pass
 * works on (plan 0.4). Pure.
 *
 * On 2026-12-22 the opening text of 38 trackers was more than a week behind
 * their own events, and no quotation, position or curve in the corpus linked
 * the page it came from, so the site shows none of them (src/lib/evidence.ts).
 * The nightly reaches these after the events and the figures, with little
 * left. This pass does nothing else, on a few trackers a day, with quota that
 * would go unused.
 */
import type { Claim, EconItem, PolItem } from '../../src/lib/schemas.js';
import { claimHasSource } from '../../src/lib/evidence.js';
import { isDatedCard } from './evidence.js';
import type { HistoryFailed, HistoryProgress } from './history.js';

/** Opening texts one session rewrites (it reads no web page). */
export const HEROES_PER_RUN = 16;
/** Trackers a day whose rows get sources, one session each. */
export const SOURCES_PER_RUN = 3;
/** A subtitle longer than this is no summary; the page opens with it (plan 2.1). */
export const SUBTITLE_LONG = 600;
/** An opening text the judge refused waits this long. */
export const HERO_RETRY_DAYS = 3;
/** A tracker this pass worked on waits this long. */
export const COOLDOWN_DAYS = 10;
/** A row that could not be sourced is not tried again before this. */
export const ROW_RETRY_DAYS = 45;
/** Enough sourced rows for a section worth reading; the rest wait until every tracker has them. */
export const ENOUGH = { quotes: 6, claims: 5, curves: 3 } as const;
/** Rows one session is asked for. */
export const PER_SESSION = { quotes: 5, claims: 4, curves: 2 } as const;

export type Kind = keyof typeof ENOUGH;
export const KINDS: readonly Kind[] = ['quotes', 'claims', 'curves'];
export const rowKey = (kind: Kind, id: string): string => `${kind}/${id}`;

export interface SectionsState {
  version: 1;
  updatedAt: string;
  /** Slug → last sources session, and the rows it could not source (row key → day). */
  trackers: Record<string, { lastAttempt: string; failed?: Record<string, string> }>;
  /** Slug → when its opening text was last tried and refused. */
  heroes: Record<string, string>;
  /** Facts of the timelines whose page was not found (topic → fact → day). */
  history?: HistoryFailed;
  /** How many facts still only name their source, and when none will (plan 1.4). */
  historyProgress?: HistoryProgress;
  /** One reading a day: what readers can check. */
  series: SectionsReading[];
}
export interface SectionsReading { date: string; staleHeroes: number; longSubtitles: number; quotes: number; claims: number; curves: number; claimsTotal: number; /** Facts of the timelines without a page to open, and all of them (since 2026-12-24). */ historyUnlinked?: number; historyTotal?: number }
export const SERIES_MAX = 120;
export const emptyState = (): SectionsState => ({ version: 1, updatedAt: '', trackers: {}, heroes: {}, series: [] });

const DAY = 86_400_000;
const daysSince = (iso: string | undefined, now: Date): number => (iso ? (now.getTime() - Date.parse(iso)) / DAY : Infinity);

export interface TrackerRows {
  slug: string;
  /** Sections the page shows. */
  sections: readonly string[];
  frozen: boolean;
  political: readonly PolItem[];
  claims: readonly Claim[];
  econ: readonly EconItem[];
}

const sourced = (t: TrackerRows): Record<Kind, number> => ({
  quotes: t.political.filter((p) => p.quote?.trim() && p.quoteSource).length,
  claims: t.claims.filter(claimHasSource).length,
  curves: t.econ.filter((e) => e.series && e.seriesSource).length,
});

const newestFirst = <T extends { id: string; lastUpdated?: string }>(rows: readonly T[]): T[] =>
  [...rows].sort((a, b) => (b.lastUpdated ?? '').localeCompare(a.lastUpdated ?? '') || a.id.localeCompare(b.id));

export interface SourcePlan { slug: string; quotes: string[]; claims: string[]; curves: string[] }

/** The rows of one tracker worth a search now; empty lists when it has enough. */
export function rowsToSource(t: TrackerRows, state: SectionsState, now: Date): SourcePlan {
  const failed = state.trackers[t.slug]?.failed ?? {};
  const free = (kind: Kind, id: string) => daysSince(failed[rowKey(kind, id)], now) >= ROW_RETRY_DAYS;
  const have = sourced(t);
  const take = (kind: Kind, section: string, ids: string[]) =>
    t.sections.includes(section) ? ids.filter((id) => free(kind, id)).slice(0, Math.max(0, Math.min(PER_SESSION[kind], ENOUGH[kind] - have[kind]))) : [];
  return {
    slug: t.slug,
    quotes: take('quotes', 'political', newestFirst(t.political.filter((p) => !(p.quote?.trim() && p.quoteSource))).map((p) => p.id)),
    claims: take('claims', 'claims', newestFirst(t.claims.filter((c) => !claimHasSource(c))).map((c) => c.id)),
    curves: take('curves', 'economic', newestFirst(t.econ.filter((e) => !(e.series && e.seriesSource) && !isDatedCard(e.label))).map((e) => e.id)),
  };
}

const size = (p: SourcePlan): number => p.quotes.length + p.claims.length + p.curves.length;

/** What people read goes first, then the trackers with most to source. */
export function pickSources(
  trackers: readonly TrackerRows[],
  state: SectionsState,
  sessions: ReadonlyMap<string, number>,
  now: Date,
  opts: { count?: number; only?: string } = {},
): SourcePlan[] {
  return trackers
    .filter((t) => (opts.only ? t.slug === opts.only : !t.frozen && daysSince(state.trackers[t.slug]?.lastAttempt, now) >= COOLDOWN_DAYS))
    .map((t) => rowsToSource(t, state, now))
    .filter((p) => size(p) > 0)
    .sort((a, b) => (sessions.get(b.slug) ?? 0) - (sessions.get(a.slug) ?? 0) || size(b) - size(a) || a.slug.localeCompare(b.slug))
    .slice(0, opts.count ?? SOURCES_PER_RUN);
}

export interface HeroNeed {
  slug: string;
  /** check-hero-freshness.ts: more than three days behind its events, or contradicted by a figure. */
  stale: boolean;
  lagDays: number;
  subtitleLength: number;
  frozen: boolean;
}

/** Opening texts behind their events, or too long to open a page with. */
export function pickHeroes(
  needs: readonly HeroNeed[],
  state: SectionsState,
  sessions: ReadonlyMap<string, number>,
  now: Date,
  opts: { count?: number; only?: string } = {},
): string[] {
  return needs
    .filter((h) => (h.stale || h.subtitleLength > SUBTITLE_LONG)
      && (opts.only ? h.slug === opts.only : !h.frozen && daysSince(state.heroes[h.slug], now) >= HERO_RETRY_DAYS))
    .sort((a, b) => (sessions.get(b.slug) ?? 0) - (sessions.get(a.slug) ?? 0) || b.lagDays - a.lagDays || a.slug.localeCompare(b.slug))
    .slice(0, opts.count ?? HEROES_PER_RUN)
    .map((h) => h.slug);
}

export function reading(trackers: readonly TrackerRows[], needs: readonly HeroNeed[], date: string): SectionsReading {
  const sum = (f: (t: TrackerRows) => number) => trackers.reduce((n, t) => n + f(t), 0);
  return {
    date,
    staleHeroes: needs.filter((h) => h.stale).length,
    longSubtitles: needs.filter((h) => h.subtitleLength > SUBTITLE_LONG).length,
    quotes: sum((t) => sourced(t).quotes),
    claims: sum((t) => sourced(t).claims),
    curves: sum((t) => sourced(t).curves),
    claimsTotal: sum((t) => t.claims.length),
  };
}
