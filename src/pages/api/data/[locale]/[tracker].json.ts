/**
 * Static JSON endpoint — /api/data/{locale}/{slug}.json, the translated
 * dashboard payload. Generated only for tracker × locale pairs where
 * `loadTrackerData` would serve translated files (`servesLocaleData`); every
 * other localized dashboard fetches the English /api/data/{slug}.json, which
 * is what it would have shown anyway. The tracker page picks the URL with
 * `trackerDataUrl()`, from the same predicate, so the two cannot disagree.
 */
import type { APIRoute, GetStaticPaths } from 'astro';
import { loadAllTrackers } from '../../../../lib/tracker-registry';
import { loadTrackerData, servesLocaleData } from '../../../../lib/data';
import { buildTrackerDataPayload } from '../../../../lib/tracker-data-payload';
import { spanishPagesOf } from '../../../../lib/event-link';
import { flattenTimelineEvents } from '../../../../lib/timeline-utils';
import { eventPlacesFor } from '../../../../lib/event-places-build';
import { alsoInForMap, mapItemIds } from '../../../../lib/also-in-build';
import type { TrackerConfig } from '../../../../lib/tracker-config';
import type { Locale } from '../../../../i18n/translations';

const LOCALES: Locale[] = ['es', 'fr', 'pt'];

export const getStaticPaths: GetStaticPaths = () => {
  const trackers = loadAllTrackers().filter(t => t.status !== 'draft');
  return LOCALES.flatMap(locale =>
    trackers
      .filter(t => servesLocaleData(t.slug, locale))
      .map(t => ({
        params: { locale, tracker: t.slug },
        props: { config: t, locale },
      })),
  );
};

export const GET: APIRoute = ({ props }) => {
  const { config, locale } = props as { config: TrackerConfig; locale: Locale };
  // Places come from the English titles in every locale, so the four maps agree.
  const english = loadTrackerData(config.slug, config.eraLabel);
  const eventPlaces = eventPlacesFor(config, english);
  // Other trackers' titles are English: the card marks them lang="en".
  const alsoIn = alsoInForMap(config.slug, mapItemIds(english, eventPlaces));
  const spanishPages = locale === 'es' ? spanishPagesOf(config.slug, flattenTimelineEvents(english.timeline)) : undefined;
  const payload = buildTrackerDataPayload(loadTrackerData(config.slug, config.eraLabel, locale), { englishFallback: true, eventPlaces, alsoIn, spanishPages });

  return new Response(JSON.stringify(payload), {
    headers: { 'Content-Type': 'application/json' },
  });
};
