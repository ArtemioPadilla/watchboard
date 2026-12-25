/**
 * Which stories a video tells. Pure: the trackers, their events and the
 * history of earlier videos are arguments, the clock too.
 *
 * Brief — the old brief read each tracker's `meta.heroHeadline`, which the
 * nightly rewrites only now and then: on 2026-12-15 two of the three "today"
 * stories were from October. Here a story is an *event* of the last
 * BRIEF_WINDOW_DAYS days, and it must be one the public can lean on:
 *   - not marked `status: "unverified"`,
 *   - at least one source of tier ≤ 2 (the same bar as a light-scan alert),
 *   - not shown by any video in the last SHOWN_WINDOW_DAYS days (by event id
 *     or by title), and not the same story as another pick (title overlap),
 *   - one per tracker, at most two per domain and two per region.
 * Ranked by the tracker's activity index, the source, how recent and how
 * widely reported it is, minus a cooldown for trackers shown lately.
 *
 * Progress — the brief's good-news edition: the same bar for sources and
 * repeats over the topics with `tone: "progress"`, whose events must report
 * something that went right (good-news.ts). Those topics move weekly, so the
 * window is PROGRESS_WINDOW_DAYS, the newest first, and they share a domain
 * and a region, so neither is capped.
 *
 * Deep dive — one live tracker with a map, enough recent verified events and
 * KPIs to explain, not deep-dived in the last DEEP_COOLDOWN_DAYS days; the
 * anchor is its best event of the last DEEP_ANCHOR_DAYS days.
 */
import type { ShownVideo, TrackerEvent, TrackerInfo } from './data.js';
import { isStrongProgress, notProgress } from './good-news.js';

export const BRIEF_WINDOW_DAYS = 2;
export const SHOWN_WINDOW_DAYS = 14;
export const BRIEF_MAX = 3;
export const BRIEF_MIN = 2;
export const PROGRESS_WINDOW_DAYS = 14;
/** One more than is told: the script session may find that one of them is not good news (judge.ts). */
export const PROGRESS_PICKS = BRIEF_MAX + 1;
/** The old progress brief showed a topic's hero headline, a rewording of its event with no id: "SpaceX Recovers Entire Starship Rocket in First Double Catch" shares 5 of 9 words with the event's title. */
export const PROGRESS_SHOWN_OVERLAP = 0.5;
export const DEEP_COOLDOWN_DAYS = 21;
export const DEEP_ANCHOR_DAYS = 4;
export const DEEP_MIN_EVENTS = 6;

const DAY_MS = 86_400_000;
export const dayDiff = (from: string, to: string): number =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);

export const bestTier = (e: Pick<TrackerEvent, 'sources'>): number => Math.min(5, ...e.sources.map((s) => s.tier));

/** Distinct publishers, by name: two links from one outlet are one report. */
export const publisherCount = (e: Pick<TrackerEvent, 'sources'>): number =>
  new Set(e.sources.map((s) => s.name.toLowerCase().replace(/^the\s+/, '').trim())).size;

export const normalizeTitle = (s: string): string =>
  s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

const STOP = new Set(['the', 'and', 'for', 'with', 'from', 'after', 'over', 'into', 'its', 'his', 'her', 'their', 'says', 'said', 'new', 'amid', 'that', 'this', 'are', 'was', 'were', 'has', 'have', 'will', 'but', 'not']);
const words = (s: string) => new Set(normalizeTitle(s).split(' ').filter((w) => w.length >= 3 && !STOP.has(w)));

/** Share of the shorter title's words found in the other one. */
export function titleOverlap(a: string, b: string): number {
  const wa = words(a);
  const wb = words(b);
  if (!wa.size || !wb.size) return 0;
  let shared = 0;
  for (const w of wa) if (wb.has(w)) shared++;
  return shared / Math.min(wa.size, wb.size);
}

export const SAME_STORY_OVERLAP = 0.6;

/**
 * What was shown in the window before `today` (today excluded, so a re-run
 * picks the same; `alsoToday` names the formats that ran earlier the same day).
 */
export function shownSets(videos: ShownVideo[], today: string, windowDays = SHOWN_WINDOW_DAYS, alsoToday: ShownVideo['format'][] = []) {
  const eventIds = new Set<string>();
  const titles: string[] = [];
  const lastShownBySlug = new Map<string, number>();
  for (const v of videos) {
    const ago = dayDiff(v.date, today);
    if (ago < (alsoToday.includes(v.format) ? 0 : 1) || ago > windowDays) continue;
    for (const id of v.eventIds) eventIds.add(id);
    titles.push(...v.headlines.filter(Boolean));
    if (v.format !== 'deepdive') {
      for (const s of v.slugs) lastShownBySlug.set(s, Math.min(lastShownBySlug.get(s) ?? Infinity, ago));
    }
  }
  return { eventIds, titles, lastShownBySlug };
}

/** Points taken off a tracker shown in the last few days (brief only). */
export function cooldown(daysAgo: number | undefined): number {
  if (daysAgo === undefined) return 0;
  if (daysAgo <= 1) return 40;
  if (daysAgo <= 2) return 22;
  if (daysAgo <= 3) return 10;
  if (daysAgo <= 5) return 4;
  return 0;
}

const WEIGHTY = /\b(kill(s|ed|ing)?|dead|deaths?|strikes?|struck|attacks?|bomb(s|ed|ing)?|invad(e|es|ed)|ceasefire|truce|election|vote|resign(s|ed)?|arrest(s|ed)?|sanctions?|earthquake|flood(s|ing)?|cyclone|hurricane|outbreak|coup|protests?|missiles?|drones?|deal|agreement|talks|summit|launch(es|ed)?)\b/i;

export interface BriefCandidate {
  event: TrackerEvent;
  tracker: TrackerInfo;
  score: number;
  why: string[];
}

export interface Exclusion {
  slug: string;
  eventId: string;
  reason: string;
}

export function scoreBriefEvent(event: TrackerEvent, tracker: TrackerInfo, today: string, lastShownDaysAgo?: number): BriefCandidate {
  const why: string[] = [];
  let score = tracker.activity * 0.4;
  why.push(`activity ${tracker.activity}`);
  const tier = bestTier(event);
  const tierPts = tier === 1 ? 12 : tier === 2 ? 8 : 0;
  score += tierPts;
  const pubs = Math.min(3, publisherCount(event));
  score += pubs * 4;
  why.push(`tier ${tier}, ${pubs} publisher(s)`);
  const ago = dayDiff(event.date, today);
  score += ago <= 0 ? 15 : ago === 1 ? 10 : 3;
  if (tracker.breaking) score += 8;
  if (WEIGHTY.test(event.title)) score += 6;
  if (event.thumbnail) score += 3;
  const cd = cooldown(lastShownDaysAgo);
  if (cd) {
    score -= cd;
    why.push(`cooldown -${cd}`);
  }
  return { event, tracker, score: Math.round(score * 10) / 10, why };
}

/** Why an event cannot be a brief story, or null. */
export function briefExclusion(e: TrackerEvent, today: string, shown: ReturnType<typeof shownSets>, windowDays = BRIEF_WINDOW_DAYS, sameTitle = 0.8): string | null {
  const ago = dayDiff(e.date, today);
  if (ago < 0) return 'dated in the future';
  if (ago > windowDays) return `older than ${windowDays} days`;
  if (e.status === 'unverified') return 'marked unverified';
  if (bestTier(e) > 2) return 'no tier 1-2 source';
  if (e.title.length < 20) return 'title too short to stand alone';
  if (!e.pageDate) return 'no event page (date does not resolve)';
  if (shown.eventIds.has(e.id)) return `shown in the last ${SHOWN_WINDOW_DAYS} days`;
  if (shown.titles.some((t) => titleOverlap(t, e.title) >= sameTitle)) return `same title shown in the last ${SHOWN_WINDOW_DAYS} days`;
  return null;
}

export function pickBrief(
  trackers: TrackerInfo[],
  eventsBySlug: Map<string, TrackerEvent[]>,
  videos: ShownVideo[],
  today: string,
): { picks: BriefCandidate[]; ranked: BriefCandidate[]; excluded: Exclusion[] } {
  const shown = shownSets(videos, today);
  const excluded: Exclusion[] = [];
  const ranked: BriefCandidate[] = [];
  for (const t of trackers) {
    let best: BriefCandidate | null = null;
    for (const e of eventsBySlug.get(t.slug) ?? []) {
      const reason = briefExclusion(e, today, shown);
      if (reason) {
        if (dayDiff(e.date, today) <= BRIEF_WINDOW_DAYS) excluded.push({ slug: t.slug, eventId: e.id, reason });
        continue;
      }
      const c = scoreBriefEvent(e, t, today, shown.lastShownBySlug.get(t.slug));
      if (!best || c.score > best.score) best = c;
    }
    if (best) ranked.push(best);
  }
  ranked.sort((a, b) => b.score - a.score || a.event.id.localeCompare(b.event.id));
  const picks: BriefCandidate[] = [];
  const count = new Map<string, number>();
  const bump = (k: string) => count.set(k, (count.get(k) ?? 0) + 1);
  for (const c of ranked) {
    if (picks.length >= BRIEF_MAX) break;
    const domain = `domain:${c.tracker.domain ?? 'other'}`;
    const region = c.tracker.region ? `region:${c.tracker.region}` : null;
    if ((count.get(domain) ?? 0) >= 2) continue;
    if (region && (count.get(region) ?? 0) >= 2) continue;
    if (picks.some((p) => titleOverlap(p.event.title, c.event.title) >= SAME_STORY_OVERLAP)) continue;
    picks.push(c);
    bump(domain);
    if (region) bump(region);
  }
  return { picks, ranked, excluded };
}

export function scoreProgressEvent(event: TrackerEvent, tracker: TrackerInfo, today: string, lastShownDaysAgo?: number): BriefCandidate {
  const tier = bestTier(event);
  const pubs = Math.min(3, publisherCount(event));
  const ago = dayDiff(event.date, today);
  const cd = cooldown(lastShownDaysAgo);
  const strong = isStrongProgress(event);
  // Freshness over a two-week window; a photo weighs more than in the daily brief, whose places speak for themselves.
  const score = 2 * (PROGRESS_WINDOW_DAYS - ago) + (strong ? 10 : 0) + (tier === 1 ? 10 : 8) + pubs * 4 + (event.thumbnail ? 6 : 0) + tracker.activity * 0.1 - cd;
  return { event, tracker, score: Math.round(score * 10) / 10, why: [`${ago} day(s) old`, `type ${event.type}`, `tier ${tier}, ${pubs} publisher(s)`, ...(cd ? [`cooldown -${cd}`] : [])] };
}

/** The events of the good-news topics that report something that went right; also what their "earlier on this topic" rows may show. */
export const progressEvents = (events: TrackerEvent[]): TrackerEvent[] => events.filter((e) => !notProgress(e));

export function pickProgress(
  trackers: TrackerInfo[],
  eventsBySlug: Map<string, TrackerEvent[]>,
  videos: ShownVideo[],
  today: string,
): { picks: BriefCandidate[]; ranked: BriefCandidate[]; excluded: Exclusion[] } {
  // The daily brief and the deep dive of the same night count: this edition runs after the brief.
  const shown = shownSets(videos, today, SHOWN_WINDOW_DAYS, ['brief', 'deepdive']);
  const excluded: Exclusion[] = [];
  const all: BriefCandidate[] = [];
  for (const t of trackers) {
    if (t.tone !== 'progress') continue;
    for (const e of eventsBySlug.get(t.slug) ?? []) {
      if (dayDiff(e.date, today) > PROGRESS_WINDOW_DAYS) continue;
      const reason = briefExclusion(e, today, shown, PROGRESS_WINDOW_DAYS, PROGRESS_SHOWN_OVERLAP) ?? notProgress(e);
      if (reason) excluded.push({ slug: t.slug, eventId: e.id, reason });
      else all.push(scoreProgressEvent(e, t, today, shown.lastShownBySlug.get(t.slug)));
    }
  }
  all.sort((a, b) => b.score - a.score || a.event.id.localeCompare(b.event.id));
  const ranked = all.filter((c, i) => all.findIndex((x) => x.tracker.slug === c.tracker.slug) === i);
  const picks: BriefCandidate[] = [];
  const other = (c: BriefCandidate) => picks.every((p) => p.event.id !== c.event.id && titleOverlap(p.event.title, c.event.title) < SAME_STORY_OVERLAP);
  for (const c of ranked) if (picks.length < PROGRESS_PICKS && other(c)) picks.push(c);
  // One story a topic, unless that leaves too few: thirteen topics rarely bring two on the same day.
  for (const c of all) if (picks.length < BRIEF_MIN && other(c)) picks.push(c);
  return { picks, ranked, excluded };
}

export interface DeepCandidate {
  tracker: TrackerInfo;
  anchor: TrackerEvent;
  score: number;
  verifiedEvents: number;
}

export function pickDeepDive(
  trackers: TrackerInfo[],
  eventsBySlug: Map<string, TrackerEvent[]>,
  kpiCount: Map<string, number>,
  videos: ShownVideo[],
  today: string,
  only?: string,
): { pick: DeepCandidate | null; ranked: DeepCandidate[]; excluded: { slug: string; reason: string }[] } {
  const recentDeep = new Map<string, number>();
  for (const v of videos) {
    if (v.format !== 'deepdive') continue;
    const ago = dayDiff(v.date, today);
    if (ago < 1) continue;
    for (const s of v.slugs) recentDeep.set(s, Math.min(recentDeep.get(s) ?? Infinity, ago));
  }
  const shown = shownSets(videos, today);
  const excluded: { slug: string; reason: string }[] = [];
  const ranked: DeepCandidate[] = [];
  for (const t of trackers) {
    if (only && t.slug !== only) continue;
    const reason = (() => {
      if (t.temporal !== 'live') return 'not a live tracker';
      if (!t.mapEnabled || !t.center) return 'no map';
      if (!only && (recentDeep.get(t.slug) ?? Infinity) <= DEEP_COOLDOWN_DAYS) return `deep dive in the last ${DEEP_COOLDOWN_DAYS} days`;
      if ((kpiCount.get(t.slug) ?? 0) < 2) return 'fewer than 2 KPIs';
      return null;
    })();
    if (reason) {
      excluded.push({ slug: t.slug, reason });
      continue;
    }
    const events = eventsBySlug.get(t.slug) ?? [];
    const verified = events.filter((e) => e.status !== 'unverified' && bestTier(e) <= 2 && dayDiff(e.date, today) <= 45 && dayDiff(e.date, today) >= 0);
    if (verified.length < DEEP_MIN_EVENTS) {
      excluded.push({ slug: t.slug, reason: `${verified.length} verified events in 45 days (< ${DEEP_MIN_EVENTS})` });
      continue;
    }
    const anchors = verified.filter((e) => dayDiff(e.date, today) <= DEEP_ANCHOR_DAYS && e.pageDate && e.detail.length >= 200 && !shown.eventIds.has(e.id));
    if (!anchors.length) {
      excluded.push({ slug: t.slug, reason: `no verified event with detail in the last ${DEEP_ANCHOR_DAYS} days` });
      continue;
    }
    const anchor = anchors
      .map((e) => scoreBriefEvent(e, t, today))
      .sort((a, b) => b.score - a.score || a.event.id.localeCompare(b.event.id))[0].event;
    const score = t.activity + Math.min(20, verified.length) + (t.breaking ? 10 : 0) + (t.domain === 'conflict' || t.domain === 'disaster' ? 5 : 0);
    ranked.push({ tracker: t, anchor, score, verifiedEvents: verified.length });
  }
  ranked.sort((a, b) => b.score - a.score || a.tracker.slug.localeCompare(b.tracker.slug));
  return { pick: ranked[0] ?? null, ranked, excluded };
}
