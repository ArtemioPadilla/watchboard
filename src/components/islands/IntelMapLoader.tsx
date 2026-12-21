/**
 * Thin loader that fetches map data on mount instead of receiving it as inline props.
 * Reduces HTML size by ~850KB per tracker page.
 */
import type { MapCategory } from '../../lib/map-utils';
import type { MapProfile } from '../../lib/map-profile';
import { useTrackerData } from './shared/useTrackerData';
import { t, type Locale } from '../../i18n/translations';
import { withEventPlaces } from '../../lib/event-places-view';
import { AlsoInContext } from './shared/AlsoInContext';

// Lazy-load the actual IntelMap to keep the loader chunk small
import { lazy, Suspense, useMemo } from 'react';
const IntelMap = lazy(() => import('./IntelMap'));

interface Props {
  trackerSlug: string;
  /** Payload URL (trackerDataUrl()); defaults to the English /api/data/{slug}.json. */
  dataUrl?: string;
  /** Page locale, for the error text. */
  locale?: Locale;
  weatherPoints?: { lat: number; lon: number; label: string }[];
  liveLayers?: string[];
  staticLayers?: string[];
  categories?: MapCategory[];
  mapCenter?: { lon: number; lat: number };
  mapBounds?: { lonMin: number; lonMax: number; latMin: number; latMax: number };
  radioCountryCodes?: string[];
  /** resolveMapProfile(config): what the map draws besides the tracker's data. */
  mapProfile?: MapProfile;
  /** `temporal: historical`: no LIVE, no wall clock, opens on everything (time-window.ts). */
  isHistorical?: boolean;
  endDate?: string;
}

export default function IntelMapLoader({ trackerSlug, dataUrl, locale = 'en', categories, mapCenter, mapBounds, weatherPoints, liveLayers, staticLayers, radioCountryCodes, mapProfile, isHistorical, endDate }: Props) {
  const { data, error } = useTrackerData(dataUrl ?? `/api/data/${trackerSlug}.json`);
  // Recent events placed from their titles (event-places.ts) join the points.
  const merged = useMemo(
    () => data ? withEventPlaces(data.mapPoints, categories ?? [], data.eventPlaces, data.events, locale) : null,
    [data, categories, locale],
  );

  if (!data || !merged) {
    return (
      <div role={error ? 'alert' : undefined} style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-muted)', fontFamily: "'JetBrains Mono', monospace", fontSize: '0.7rem' }}>
        {error ? t('trackerData.loadError', locale) : 'Loading map data…'}
      </div>
    );
  }

  return (
    <AlsoInContext.Provider value={data.alsoIn}>
      <Suspense fallback={<div style={{ width: '100%', height: '100%' }} />}>
        <IntelMap
          points={merged.points}
          lines={data.mapLines}
          events={data.events}
          categories={merged.categories}
          mapCenter={mapCenter}
          mapBounds={mapBounds}
          weatherPoints={weatherPoints}
          trackerSlug={trackerSlug}
          liveLayers={liveLayers}
          staticLayers={staticLayers}
          radioCountryCodes={radioCountryCodes}
          mapProfile={mapProfile}
          isHistorical={isHistorical}
          endDate={endDate}
        />
      </Suspense>
    </AlsoInContext.Provider>
  );
}
