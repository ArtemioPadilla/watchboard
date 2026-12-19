/**
 * Thin loader for the timeline: it renders the section header server-side
 * and fetches the eras from the dashboard payload on mount, instead of
 * receiving the whole timeline as inline props (~2 MB of HTML on
 * /iran-conflict/, review 2026-12 F-01). The payload request is shared with
 * the map and the mobile shell (tracker-data-client.ts).
 */
import { lazy, Suspense, type CSSProperties } from 'react';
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

const noteStyle: CSSProperties = {
  minHeight: 160,
  margin: 0,
  padding: '1rem 0',
  color: 'var(--text-muted)',
  fontFamily: "'JetBrains Mono', monospace",
  fontSize: '0.75rem',
};

function Placeholder({ locale, error }: { locale: Locale; error: boolean }) {
  return (
    <section className="section" id="sec-timeline" aria-busy={!error}>
      <div className="section-header">
        <span className="section-num">01</span>
        <h2 className="section-title">{t('timeline.title', locale)}</h2>
      </div>
      <p style={noteStyle} role={error ? 'alert' : undefined}>
        {error ? t('trackerData.loadError', locale) : t('timeline.loading', locale)}
      </p>
    </section>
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
