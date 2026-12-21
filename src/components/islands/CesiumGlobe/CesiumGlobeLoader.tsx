/**
 * The globe page's island. It used to receive every map point, line and event
 * (and artemis-2's 580 KB trajectory) as inline props: /iran-conflict/globe/
 * was 2.8 MB of HTML, the dashboard 0.5 MB. Like IntelMapLoader, it now
 * fetches the dashboard payload (/api/data/{slug}.json, shared with the
 * dashboard through the browser cache) and, for a mission, /api/mission/{slug}.json.
 *
 * The Cesium chunk is requested when this module loads, not after the data
 * arrives, so the two downloads overlap. A failed request shows an error
 * instead of "Loading…" forever (docs/silent-failure-patterns.md).
 */
import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import type { CesiumGlobeProps } from './CesiumGlobe';
import type { MissionTrajectory } from '../../../lib/schemas';
import { useTrackerData } from '../shared/useTrackerData';
import { useLocale } from '../../../i18n/useLocale';
import { t } from '../../../i18n/translations';
import { withEventPlaces } from '../../../lib/event-places-view';
import { AlsoInContext } from '../shared/AlsoInContext';

const loadGlobe = () => import('./CesiumGlobe');
const globeChunk = typeof window === 'undefined' ? null : loadGlobe();
const CesiumGlobe = lazy(() => globeChunk ?? loadGlobe());

type Props = Omit<CesiumGlobeProps, 'points' | 'lines' | 'events' | 'kpis' | 'meta' | 'missionTrajectory'> & {
  /** Payload URL; defaults to /api/data/{trackerSlug}.json. */
  dataUrl?: string;
  /** /api/mission/{slug}.json when the tracker has a trajectory; absent otherwise. */
  missionUrl?: string;
};

interface MissionState {
  trajectory: MissionTrajectory | null;
  error: Error | null;
  done: boolean;
}

function useMission(url: string | undefined): MissionState {
  const [state, setState] = useState<MissionState>({ trajectory: null, error: null, done: !url });
  useEffect(() => {
    if (!url) return;
    let cancelled = false;
    fetch(url)
      .then(async (res) => {
        if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
        return (await res.json()) as MissionTrajectory;
      })
      .then(
        (trajectory) => { if (!cancelled) setState({ trajectory, error: null, done: true }); },
        (err: unknown) => {
          const error = err instanceof Error ? err : new Error(String(err));
          console.error('[mission data]', error);
          if (!cancelled) setState({ trajectory: null, error, done: true });
        },
      );
    return () => { cancelled = true; };
  }, [url]);
  return state;
}

const STATUS_STYLE = {
  position: 'fixed',
  inset: 0,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  color: 'var(--text-muted, #9498a8)',
  fontFamily: "'JetBrains Mono', monospace",
  fontSize: '0.75rem',
} as const;

export default function CesiumGlobeLoader({ dataUrl, missionUrl, ...rest }: Props) {
  const locale = useLocale();
  const { data, error } = useTrackerData(dataUrl ?? `/api/data/${rest.trackerSlug}.json`);
  const mission = useMission(missionUrl);
  const failed = error ?? mission.error;
  // Recent events placed from their titles (event-places.ts) join the points.
  const merged = useMemo(
    () => data ? withEventPlaces(data.mapPoints, rest.categories ?? [], data.eventPlaces, data.events, locale) : null,
    [data, rest.categories, locale],
  );

  if (failed) {
    return <div role="alert" style={STATUS_STYLE} data-testid="globe-load-error">{t('trackerData.loadError', locale)}</div>;
  }
  if (!data || !merged || !mission.done) {
    return <div role="status" style={STATUS_STYLE} data-testid="globe-loading">{t('mobile.loadingGlobe', locale)}</div>;
  }
  return (
    <AlsoInContext.Provider value={data.alsoIn}>
      <Suspense fallback={<div role="status" style={STATUS_STYLE}>{t('mobile.loadingGlobe', locale)}</div>}>
        <CesiumGlobe
          {...rest}
          categories={merged.categories}
          points={merged.points}
          lines={data.mapLines}
          events={data.events}
          kpis={data.kpis}
          meta={data.meta}
          missionTrajectory={mission.trajectory}
        />
      </Suspense>
    </AlsoInContext.Provider>
  );
}
