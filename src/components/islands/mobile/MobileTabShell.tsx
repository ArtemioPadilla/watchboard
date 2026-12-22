// src/components/islands/mobile/MobileTabShell.tsx
import { useState, useMemo, useCallback, useRef, useEffect } from 'react';
import type { PayloadEnglishFallback } from '../../../lib/tracker-data-payload';
import MobileHeader from './MobileHeader';
import MobileTabBar, { TAB_LABEL_KEYS, type MobileTab } from './MobileTabBar';
import MobileMapTab from './MobileMapTab';
import MobileFeedTab from './MobileFeedTab';
import { isLiveTracker } from '../../../lib/time-window';
import MobileDataTab from './MobileDataTab';
import MobileIntelTab from './MobileIntelTab';
import { haptic } from '../../../lib/haptic';
import { t } from '../../../i18n/translations';
import { useLocale } from '../../../i18n/useLocale';
import type { MapPoint, MapLine, KpiItem, CasualtyRow, EconItem, Claim, PolItem, TimelineEra, StrikeItem, Asset, Meta } from '../../../lib/schemas';
import type { FlatEvent } from '../../../lib/timeline-utils';
import type { MapCategory } from '../../../lib/map-utils';
import IslandErrorBoundary from '../shared/IslandErrorBoundary';
import { IslandErrorFallback } from '../shared/IslandErrorFallback';
import type { MapProfile } from '../../../lib/map-profile';

const TAB_ORDER: MobileTab[] = ['map', 'feed', 'data', 'intel'];
const SWIPE_THRESHOLD = 80;

interface Props {
  // Config
  operationName: string;
  languageLink?: { href: string; locale: string; name: string };
  trackerSlug: string;
  globeEnabled?: boolean;
  isHistorical?: boolean;
  // Map data
  mapPoints: MapPoint[];
  mapLines: MapLine[];
  events: FlatEvent[];
  categories: MapCategory[];
  mapCenter?: { lon: number; lat: number };
  mapBounds?: { lonMin: number; lonMax: number; latMin: number; latMax: number };
  /** E5 layers offered on this tracker (registry ids / static layer ids). */
  liveLayers?: string[];
  staticLayers?: string[];
  radioCountryCodes?: string[];
  mapProfile?: MapProfile;
  // KPIs
  kpis: KpiItem[];
  // Globe-specific (optional)
  meta?: Meta;
  cameraPresets?: Record<string, { lon: number; lat: number; alt: number; pitch: number; heading: number; label?: string }>;
  endDate?: string;
  clocks?: { label: string; offsetHours: number }[];
  // Section data
  heroSubtitle: string;
  casualties: CasualtyRow[];
  econ: EconItem[];
  claims: Claim[];
  political: PolItem[];
  timeline: TimelineEra[];
  strikeTargets: StrikeItem[];
  retaliationData: StrikeItem[];
  assetsData: Asset[];
  militaryTabs?: any[];
  /** Which events are English on a localized page (payload list, or all of them). */
  englishFallback?: PayloadEnglishFallback;
  allEnglish?: boolean;
  // Initial state
  initialMapMode?: '2d' | '3d';
}

export default function MobileTabShell(props: Props) {
  return (
    <IslandErrorBoundary fallback={<IslandErrorFallback feature="the mobile tab bar" />}>
      <MobileTabShellInner {...props} />
    </IslandErrorBoundary>
  );
}

/** One h2 per tab panel (sr-only): the mobile dashboard had no headings at all. */
function TabHeading({ tab, locale }: { tab: MobileTab; locale: ReturnType<typeof useLocale> }) {
  return <h2 className="sr-only">{t(TAB_LABEL_KEYS[tab] as Parameters<typeof t>[0], locale)}</h2>;
}

function MobileTabShellInner(props: Props) {
  const locale = useLocale();
  const [activeTab, setActiveTab] = useState<MobileTab>('feed');
  const [mapMode, setMapMode] = useState<'2d' | '3d'>(props.initialMapMode ?? '2d');
  const [showCoach, setShowCoach] = useState(false);

  // Coach mark: show once per tracker on first visit
  useEffect(() => {
    const key = `mtab-coach-${props.trackerSlug}`;
    if (!localStorage.getItem(key)) {
      setShowCoach(true);
      localStorage.setItem(key, '1');
    }
  }, [props.trackerSlug]);

  const toggleMapMode = useCallback(() => {
    setMapMode(prev => (prev === '2d' ? '3d' : '2d'));
  }, []);

  // Feed badge: count events on the latest available date
  const feedBadge = useMemo(() => {
    if (!props.events.length) return 0;
    const dates = props.events.map(e => e.resolvedDate).sort();
    const latestDate = dates[dates.length - 1];
    return props.events.filter(e => e.resolvedDate === latestDate).length;
  }, [props.events]);

  // ── Swipe between tabs (#1) ──
  const swipeRef = useRef<{ x: number; y: number; t: number } | null>(null);

  const handleSwipeStart = useCallback((e: React.TouchEvent) => {
    swipeRef.current = {
      x: e.touches[0].clientX,
      y: e.touches[0].clientY,
      t: Date.now(),
    };
  }, []);

  // I1 fix: use functional setActiveTab to avoid stale closure on activeTab
  const handleSwipeEnd = useCallback((e: React.TouchEvent) => {
    if (!swipeRef.current) return;
    const startData = swipeRef.current;
    swipeRef.current = null;

    const dx = e.changedTouches[0].clientX - startData.x;
    const dy = e.changedTouches[0].clientY - startData.y;
    const dt = Date.now() - startData.t;

    // Must be fast, mostly horizontal, and exceed threshold
    if (dt > 400 || Math.abs(dx) < SWIPE_THRESHOLD || Math.abs(dx) < Math.abs(dy) * 1.5) return;

    setActiveTab(currentTab => {
      // Skip swipe on map tab — map needs full touch control
      if (currentTab === 'map') return currentTab;
      const idx = TAB_ORDER.indexOf(currentTab);
      if (dx < 0 && idx < TAB_ORDER.length - 1) {
        haptic();
        return TAB_ORDER[idx + 1];
      } else if (dx > 0 && idx > 0) {
        haptic();
        return TAB_ORDER[idx - 1];
      }
      return currentTab;
    });
  }, []);

  const handleTabChange = useCallback((tab: MobileTab) => {
    setActiveTab(tab);
    haptic();
  }, []);

  return (
    <div className="mtab-shell">
      <MobileHeader
        operationName={props.operationName}
        languageLink={props.languageLink}
        trackerSlug={props.trackerSlug}
        mapMode={mapMode}
        onToggleMapMode={toggleMapMode}
        globeEnabled={props.globeEnabled}
        isHistorical={props.isHistorical}
      />

      <div
        className="mtab-content"
        onTouchStart={handleSwipeStart}
        onTouchEnd={handleSwipeEnd}
      >
        {/* MAP tab — stays mounted, hidden when inactive to preserve Leaflet state */}
        <div
          id="tabpanel-map"
          role="tabpanel"
          aria-labelledby="tab-map"
          style={{
            display: activeTab === 'map' ? 'flex' : 'none',
            flexDirection: 'column',
            height: '100%',
          }}
        >
          <TabHeading tab="map" locale={locale} />
          <MobileMapTab
            mode={mapMode}
            points={props.mapPoints}
            lines={props.mapLines}
            events={props.events}
            categories={props.categories}
            kpis={props.kpis}
            mapCenter={props.mapCenter}
            mapBounds={props.mapBounds}
            liveLayers={props.liveLayers}
            staticLayers={props.staticLayers}
            radioCountryCodes={props.radioCountryCodes}
            mapProfile={props.mapProfile}
            trackerSlug={props.trackerSlug}
            meta={props.meta}
            cameraPresets={props.cameraPresets}
            isHistorical={props.isHistorical}
            endDate={props.endDate}
            clocks={props.clocks}
          />
        </div>

        {activeTab === 'feed' && (
          <div id="tabpanel-feed" role="tabpanel" aria-labelledby="tab-feed">
            <TabHeading tab="feed" locale={locale} />
            <MobileFeedTab
              heroSubtitle={props.heroSubtitle}
              events={props.events}
              trackerSlug={props.trackerSlug}
              englishFallback={props.englishFallback}
              allEnglish={props.allEnglish}
            />
          </div>
        )}

        {activeTab === 'data' && (
          <div id="tabpanel-data" role="tabpanel" aria-labelledby="tab-data">
            <TabHeading tab="data" locale={locale} />
            <MobileDataTab
              kpis={props.kpis}
              casualties={props.casualties}
              econ={props.econ}
              strikeTargets={props.strikeTargets}
              retaliationData={props.retaliationData}
              assetsData={props.assetsData}
              live={isLiveTracker(!!props.isHistorical, props.endDate, new Date().toISOString().slice(0, 10))}
            />
          </div>
        )}

        {activeTab === 'intel' && (
          <div id="tabpanel-intel" role="tabpanel" aria-labelledby="tab-intel">
            <TabHeading tab="intel" locale={locale} />
            <MobileIntelTab
              claims={props.claims}
              political={props.political}
              timeline={props.timeline}
            />
          </div>
        )}
      </div>

      <MobileTabBar
        activeTab={activeTab}
        onTabChange={handleTabChange}
        feedBadge={feedBadge}
      />

      {showCoach && (
        <div className="mtab-coach-overlay" onClick={() => setShowCoach(false)}>
          <div className="mtab-coach-text">
            {t('mobile.coachExplore', locale)} <strong>{props.operationName}</strong> {t('mobile.coachTracker', locale)}<br />
            {t('mobile.coachInstructions', locale)}
          </div>
        </div>
      )}
    </div>
  );
}
