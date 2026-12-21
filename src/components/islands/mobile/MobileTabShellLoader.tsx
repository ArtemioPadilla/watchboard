/**
 * Thin loader that fetches tracker data on mount instead of receiving it as inline props.
 * Reduces HTML size by ~1.6MB per tracker page.
 */
import { lazy, Suspense, useMemo } from 'react';
import type { MapCategory } from '../../../lib/map-utils';
import { useTrackerData } from '../shared/useTrackerData';
import { t, type Locale } from '../../../i18n/translations';
import { withEventPlaces } from '../../../lib/event-places-view';
import { AlsoInContext } from '../shared/AlsoInContext';

const MobileTabShell = lazy(() => import('./MobileTabShell'));

interface Props {
  trackerSlug: string;
  /** Payload URL (trackerDataUrl()); defaults to the English /api/data/{slug}.json. */
  dataUrl?: string;
  /** Page locale, for the error text. */
  locale?: Locale;
  operationName: string;
  globeEnabled?: boolean;
  isHistorical?: boolean;
  categories: MapCategory[];
  mapCenter?: { lon: number; lat: number };
  mapBounds?: { lonMin: number; lonMax: number; latMin: number; latMax: number };
  /** E5 layers offered on this tracker (registry ids / static layer ids). */
  liveLayers?: string[];
  staticLayers?: string[];
  radioCountryCodes?: string[];
  cameraPresets?: Record<string, { lon: number; lat: number; alt: number; pitch: number; heading: number; label?: string }>;
  endDate?: string;
  clocks?: { label: string; offsetHours: number }[];
  militaryTabs?: any[];
  /** The page reads the English payload on a localized route: every event is English (fallback-lang.ts). */
  allEnglish?: boolean;
  /** The header's language link (language-links.ts `primaryAlternate`). */
  languageLink?: { href: string; locale: string; name: string };
}

export default function MobileTabShellLoader(props: Props) {
  const { data, error } = useTrackerData(props.dataUrl ?? `/api/data/${props.trackerSlug}.json`);
  // Recent events placed from their titles (event-places.ts) join the points.
  const merged = useMemo(
    () => data ? withEventPlaces(data.mapPoints, props.categories, data.eventPlaces, data.events, props.locale ?? 'en') : null,
    [data, props.categories, props.locale],
  );

  if (!data || !merged) {
    return (
      <div role={error ? 'alert' : undefined} style={{ width: '100vw', height: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', textAlign: 'center', background: 'var(--bg-primary)', color: 'var(--text-muted)', fontFamily: "'JetBrains Mono', monospace", fontSize: '0.8rem' }}>
        {error ? t('trackerData.loadError', props.locale ?? 'en') : 'Loading…'}
      </div>
    );
  }

  return (
    <AlsoInContext.Provider value={data.alsoIn}>
      <Suspense fallback={<div style={{ width: '100vw', height: '100vh' }} />}>
        <MobileTabShell
          operationName={props.operationName}
          languageLink={props.languageLink}
          trackerSlug={props.trackerSlug}
          globeEnabled={props.globeEnabled}
          isHistorical={props.isHistorical}
          mapPoints={merged.points}
          mapLines={data.mapLines}
          events={data.events}
          categories={merged.categories}
          mapCenter={props.mapCenter}
          mapBounds={props.mapBounds}
          liveLayers={props.liveLayers}
          staticLayers={props.staticLayers}
          radioCountryCodes={props.radioCountryCodes}
          kpis={data.kpis}
          meta={data.meta}
          cameraPresets={props.cameraPresets}
          endDate={props.endDate}
          clocks={props.clocks}
          heroSubtitle={data.meta.heroSubtitle}
          casualties={data.casualties}
          econ={data.econ}
          claims={data.claims}
          political={data.political}
          timeline={data.timeline}
          strikeTargets={data.strikeTargets}
          retaliationData={data.retaliationData}
          assetsData={data.assetsData}
          militaryTabs={props.militaryTabs}
          englishFallback={data.englishFallback}
          allEnglish={props.allEnglish}
        />
      </Suspense>
    </AlsoInContext.Provider>
  );
}
