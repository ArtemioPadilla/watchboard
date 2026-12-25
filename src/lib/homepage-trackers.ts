/**
 * homepage-trackers.ts — the CommandCenter shell payload, built once for the
 * four homepages (/, /es/, /fr/, /pt/), which used to carry four copies of
 * this code (and three of them skipped usableMedia()).
 *
 * The payload is serialized into the homepage HTML as island props, where
 * Astro wraps every value as `[0, value]` and HTML-escapes the quotes, so a
 * byte here costs about two in the page. Keep only what first paint needs
 * (see TrackerCardShell); anything for an expanded or paused state belongs
 * in /api/cards/{slug}.json.
 *
 * - `topKpis` carries `{ value, label }` only. Every consumer (sidebar chips,
 *   the tour's card, the phone's stories) reads those two
 *   fields; the full KPI objects (source, notes, deltas, timestamps) were
 *   345 KB of the 654 KB of props in December 2026.
 * - `sections` is left out: no CommandCenter surface reads it (27 KB).
 * - `ownHeadline` is the headline in the language of the page (the UI language
 *   is the URL's, #542), absent in English.
 * - `latestEventMedia.url` asks the image CDN for HOMEPAGE_IMAGE_WIDTH when
 *   it can (sizedThumbnail): the largest surface that draws it is the
 *   mobile story card. Only a picture known to be at least
 *   LARGE_CARD_MIN_WIDTH wide qualifies (largeEnough(): measured `width`, or
 *   a resizing CDN that serves that width); a smaller one stays on the
 *   event's own surfaces and the card shows the tracker's map instead of a
 *   blown-up 350 px picture or a 128 px logo.
 */
import type { TrackerConfig } from './tracker-config';
import type { Locale } from '../i18n/translations';
import type { TrackerCardShell } from './tracker-directory-utils';
import { loadTrackerData } from './data';
import { metaEnglish, NO_FALLBACK } from './fallback-lang';
import { computeActivity, countKpiDeltas } from './activity-index';
import { resolveEventDate } from './timeline-utils';
import { firstLargeThumbnail, LARGE_CARD_MIN_WIDTH } from './media-utils';
import { globeOffered } from './globe-offer';
import { topicOpen } from './page-frame';
import { localText, localValue, topicName } from './local-text';

/** Widest the homepage draws `latestEventMedia` (mobile story card at 2×). */
export const HOMEPAGE_IMAGE_WIDTH = 640;

export type HomepageTracker = TrackerCardShell & { seriesId?: string };

function plainHeadline(raw: string | undefined): string | undefined {
  return raw?.replace(/<[^>]+>/g, ' ').replace(/\s{2,}/g, ' ').trim();
}

/** One tracker's shell payload. `now` is injectable for tests. */
export function homepageTracker(t: TrackerConfig, locale: Locale, now = Date.now()): HomepageTracker {
  let topKpis: Array<{ value: string; label: string }> = [];
  let dayCount = 0;
  let lastUpdated = t.startDate;
  let headline: string | undefined;
  let ownHeadline: string | undefined;
  let latestEventMedia: { url: string; source: string; tier: number } | undefined;
  let isBreaking = false;
  let globeEnabled = false;
  let recentEventCount = 0;
  let avgSourceTier = 0;
  let sectionsUpdatedCount = 0;
  let activity: ReturnType<typeof computeActivity> | undefined;

  try {
    const data = loadTrackerData(t.slug, t.eraLabel);
    globeEnabled = globeOffered(t, data);
    topKpis = data.kpis.slice(0, 3).map((k) => ({ value: localValue(k.value, locale).text, label: localText(k.label, locale).text }));
    dayCount = data.meta.dayCount;
    lastUpdated = data.meta.lastUpdated;
    headline = plainHeadline(data.meta.heroHeadline);
    const latestDigest = data.digests[0];
    if (latestDigest) sectionsUpdatedCount = latestDigest.sectionsUpdated?.length ?? 0;

    // Latest hero thumbnail only — the full eventImages[] gallery lives in
    // /api/cards/{slug}.json. Walk events newest-first and pick the first
    // T1/T2 image large enough for a large card.
    const allEvents = data.timeline.flatMap((era) => era.events).reverse();
    for (const evt of allEvents) {
      if (latestEventMedia) break;
      if (!evt.media?.length) continue;
      const bestSource = evt.sources.filter((s) => s.tier <= 2).sort((a, b) => a.tier - b.tier)[0];
      if (!bestSource) continue;
      const image = firstLargeThumbnail(evt.media, { width: HOMEPAGE_IMAGE_WIDTH, minWidth: LARGE_CARD_MIN_WIDTH });
      if (image?.thumbnail) {
        latestEventMedia = { url: image.thumbnail, source: image.source || bestSource.name, tier: bestSource.tier };
      }
    }

    // Relevance scoring inputs
    const sevenDaysAgo = now - 7 * 24 * 3600_000;
    const oneDayAgo = now - 24 * 3600_000;
    let recentTierSum = 0;
    let recentTierCount = 0;
    let last24hCount = 0;
    let hasT1InLast24h = false;
    // Events carry a human `year` ("Dec 5, 2026"), not `date`. The four
    // .astro copies read `evt.date` — never type-checked, always NaN — so
    // recentEventCount was 0 for every tracker and the ticker showed only
    // trackers flagged `meta.breaking`.
    const eventDates = allEvents.map((e) => resolveEventDate(e.year) ?? '');
    allEvents.forEach((evt, i) => {
      const evtDate = new Date(eventDates[i]).getTime();
      if (evtDate >= sevenDaysAgo) {
        recentEventCount++;
        for (const s of evt.sources) {
          recentTierSum += s.tier;
          recentTierCount++;
        }
      }
      if (evtDate >= oneDayAgo) {
        last24hCount++;
        if (evt.sources.some((s) => s.tier === 1)) hasT1InLast24h = true;
      }
    });
    avgSourceTier = recentTierCount > 0 ? recentTierSum / recentTierCount : 4;
    activity = computeActivity({
      // Timeline events carry a human `year` string, not a date: resolve it
      // the same way generate-api does or every event falls outside the window.
      events: allEvents.map((e, i) => ({ date: eventDates[i], sources: e.sources })),
      breaking: data.meta.breaking,
      lastUpdated: data.meta.lastUpdated,
      sectionsUpdatedCount,
      kpiDeltaCount: countKpiDeltas(data.kpis),
      latestDigestDate: latestDigest?.date ?? null,
      temporal: t.temporal,
      // The interval lives at ai.updateIntervalDays; generate-api and
      // /api/cards pass the (absent) top-level field too, so every surface
      // uses the default window. Kept equal to them until all move together.
      updateIntervalDays: undefined,
    });
    // Explicit breaking flag from meta takes precedence; fall back to heuristic
    isBreaking = data.meta.breaking ?? (last24hCount >= 3 && hasT1InLast24h);
  } catch {
    // Tracker may not have data yet — use config defaults
  }

  // The headline in the page's language, in the shell so collapsed cards
  // render it on first paint. It was only looked up for /es/: /fr/ showed 0 of
  // 139 in French while 97 were translated (24 Dec 2026).
  if (locale !== 'en') {
    try {
      // Only a translated one: marking an English headline as the page's would hide its lang="en".
      const own = loadTrackerData(t.slug, t.eraLabel, locale);
      if (!metaEnglish(own.englishFallback ?? NO_FALLBACK, 'headline')) ownHeadline = plainHeadline(own.meta.heroHeadline);
    } catch {
      // No data in this language: the English headline.
    }
  }

  return {
    slug: t.slug,
    shortName: topicName(t.slug, t.shortName, locale),
    name: t.name,
    description: t.description,
    icon: t.icon,
    color: t.color,
    status: t.status,
    // As the topic's own page says it: a country is followed whatever its file covers.
    temporal: topicOpen(t, isoDay(now)) ? 'live' : 'historical',
    domain: t.domain,
    region: t.region,
    country: t.country,
    state: t.state,
    city: t.city,
    neighborhood: t.neighborhood,
    geoPath: t.geoPath,
    geoSecondary: t.geoSecondary,
    aggregate: t.aggregate,
    startDate: t.startDate,
    endDate: t.endDate,
    seriesId: t.series?.id,
    seriesName: t.series?.name,
    seriesOrder: t.series?.order,
    isHub: t.series?.isHub,
    mapEnabled: t.map?.enabled,
    globeEnabled,
    mapCenter: t.map?.center,
    dayCount,
    lastUpdated,
    headline,
    ownHeadline,
    topKpis,
    latestEventMedia,
    isBreaking,
    recentEventCount,
    avgSourceTier,
    sectionsUpdatedCount,
    activity: activity ? { score: activity.score } : undefined,
  };
}

const isoDay = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

/** Everything a homepage passes to CommandCenter besides basePath/locale. */
export function homepagePayload(trackers: readonly TrackerConfig[], locale: Locale, now = Date.now()) {
  const nonDraft = trackers.filter((t) => t.status !== 'draft');
  const active = trackers.filter((t) => t.status === 'active');
  const liveCount = active.filter((t) => topicOpen(t, isoDay(now))).length;
  const historicalCount = active.length - liveCount;
  const serializedTrackers = nonDraft.map((t) => homepageTracker(t, locale, now));

  const oneDayMs = 24 * 3600_000;
  const updatedTodayCount = serializedTrackers.filter((t) => now - new Date(t.lastUpdated).getTime() < oneDayMs).length;

  return {
    trackers: serializedTrackers,
    trackerCount: nonDraft.length,
    liveCount,
    historicalCount,
    updatedTodayCount,
  };
}
