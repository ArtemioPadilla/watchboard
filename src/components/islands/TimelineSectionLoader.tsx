/**
 * Thin loader for the timeline: it fetches the eras from the dashboard
 * payload on mount instead of receiving the whole timeline as inline props
 * (~2 MB of HTML on /iran-conflict/, review 2026-12 F-01). The request is
 * shared with the map (tracker-data-client.ts); the page draws the heading.
 */
import { lazy, Suspense } from 'react';
import { t, type Locale } from '../../i18n/translations';
import { useTrackerData } from './shared/useTrackerData';

const TimelineSection = lazy(() => import('./TimelineSection'));

interface Props {
  /** `/api/data/{slug}.json` or its localized sibling — see trackerDataUrl(). */
  dataUrl: string;
  /** Page locale, known at build time, for the placeholder and error text. */
  locale?: Locale;
  /** `dataUrl` is the English payload on a localized page: all of it is English text. */
  allEnglish?: boolean;
}

function Placeholder({ locale, error }: { locale: Locale; error: boolean }) {
  return (
    <p className="topic-map-note" role={error ? 'alert' : undefined} aria-busy={!error}>
      {t(error ? 'trackerData.loadError' : 'timeline.loading', locale)}
    </p>
  );
}

export default function TimelineSectionLoader({ dataUrl, locale = 'en', allEnglish = false }: Props) {
  const { data, error } = useTrackerData(dataUrl);

  if (!data) return <Placeholder locale={locale} error={!!error} />;

  return (
    <Suspense fallback={<Placeholder locale={locale} error={false} />}>
      <TimelineSection timeline={data.timeline} pageLocale={locale} englishFallback={data.englishFallback} allEnglish={allEnglish} />
    </Suspense>
  );
}
