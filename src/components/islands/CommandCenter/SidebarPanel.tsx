import { useState, useMemo, useCallback, useRef, useEffect, memo, Fragment } from 'react';
import type { CSSProperties } from 'react';
import {
  type TrackerCardData,
  filterTrackers,
  groupTrackers,
  computeFreshness,
  buildDateline,
} from '../../../lib/tracker-directory-utils';
import { t, trackerHref, SUPPORTED_LOCALES, type Locale } from '../../../i18n/translations';
import { isNewTabClick } from '../../../lib/link-click';
import { localizedHeadline } from '../../../lib/fallback-lang';
import { takeOpenLinkFocus } from './keyboard-open';
import ViewModeToggle from './ViewModeToggle';
import type { ViewMode } from './ViewModeToggle';
import GeoAccordion from './GeoAccordion';
import FeedRow from './FeedRow';
import HeroCard from './HeroCard';
import { selectHeroTracker } from '../../../lib/hero-selection';
import { sortByRelevance, sortByActivity } from '../../../lib/relevance';
import { bucketFeed, feedSegments, feedOrder, feedLayout, isOlder } from '../../../lib/feed-buckets';
import { EMPTY_INTERESTS, type Interests, type interestOptions as computeInterestOptions } from '../../../lib/interests';
import InterestChips from '../shared/InterestChips';
import { useTrackerDetail } from './useTrackerDetail';

/** OSM tile fallback for the expanded-row thumbnail (media → tile → hidden). */
function mapTileUrl(lat: number, lon: number, zoom = 5): string {
  const n = Math.pow(2, zoom);
  const x = Math.floor(((lon + 180) / 360) * n);
  const y = Math.floor(
    ((1 - Math.log(Math.tan((lat * Math.PI) / 180) + 1 / Math.cos((lat * Math.PI) / 180)) / Math.PI) / 2) * n,
  );
  return `https://tile.openstreetmap.org/${zoom}/${x}/${y}.png`;
}

interface Props {
  trackers: TrackerCardData[];
  basePath: string;
  activeTracker: string | null;
  hoveredTracker: string | null;
  followedSlugs: string[];
  interests?: Interests;
  /** Chip options for the interests block; the block is hidden without it. */
  interestOptions?: ReturnType<typeof computeInterestOptions>;
  onToggleInterest?: (kind: 'domains' | 'regions', value: string) => void;
  onClearInterests?: () => void;
  /** 'pending' until CommandCenter reads storage after mount (SSR renders nothing). */
  interestsNudge?: 'pending' | 'show' | 'hide';
  onDismissInterestsNudge?: () => void;
  compareSlugs: string[];
  liveCount: number;
  historicalCount: number;
  isMobile?: boolean;
  onSelectTracker: (slug: string | null) => void;
  onHoverTracker: (slug: string | null) => void;
  onToggleFollow: (slug: string) => void;
  onToggleCompare: (slug: string) => void;
  locale?: import('../../../i18n/translations').Locale;
  onToggleLocale?: () => void;
  searchRef?: React.RefObject<HTMLInputElement | null>;
  viewMode?: ViewMode;
  onChangeViewMode?: (mode: ViewMode) => void;
  // Geo interaction props (geographic mode)
  geoExpandedKeys?: Set<string>;
  onGeoExpandedKeysChange?: (keys: Set<string>) => void;
  onHoverGeoNode?: (nodeId: string, level: string) => void;
  onLeaveGeoNode?: () => void;
  onClickGeoNode?: (nodeId: string, level: string) => void;
  activeGeoPath?: string[] | null;
  // Current tracker featured by broadcast cycle (drives LIVE pulse + auto-scroll)
  featuredSlug?: string | null;
}

// ── TrackerRow ──

const TrackerRow = memo(function TrackerRow({
  tracker,
  basePath,
  isActive,
  isHovered,
  isFollowed,
  isCompared,
  isLive,
  onSelect,
  onHover,
  onToggleFollow,
  onToggleCompare,
  locale = 'en',
}: {
  tracker: TrackerCardData;
  basePath: string;
  isActive: boolean;
  isHovered: boolean;
  isFollowed: boolean;
  isCompared: boolean;
  isLive: boolean;
  onSelect: (slug: string | null) => void;
  onHover: (slug: string | null) => void;
  onToggleFollow: (slug: string) => void;
  onToggleCompare: (slug: string) => void;
  locale?: Locale;
}) {
  const color = tracker.color || '#3498db';
  const dateline = buildDateline(tracker);
  const freshness = computeFreshness(tracker.lastUpdated);
  const href = trackerHref(basePath, tracker.slug, locale);
  const rowRef = useRef<HTMLDivElement>(null);
  const openLinkRef = useRef<HTMLAnchorElement>(null);

  // Selected from the keyboard (Enter on the feed row's link, which this card
  // replaced): focus "Open dashboard", so the next Enter navigates (round 2, #7).
  useEffect(() => {
    if (isActive && takeOpenLinkFocus(tracker.slug)) openLinkRef.current?.focus();
  }, [isActive, tracker.slug]);

  // Expanded-row thumbnail fallback: event media → OSM tile → hidden.
  const [mediaThumbFailed, setMediaThumbFailed] = useState(false);
  const [tileThumbFailed, setTileThumbFailed] = useState(false);
  const showMediaThumb = !!tracker.latestEventMedia && !mediaThumbFailed;
  const tileThumbUrl = tracker.mapCenter && !tileThumbFailed
    ? mapTileUrl(tracker.mapCenter.lat, tracker.mapCenter.lon)
    : undefined;
  const expandedThumbUrl = showMediaThumb ? tracker.latestEventMedia!.url : tileThumbUrl;

  // Lazy-fetch detail (es translations, full digest) when this row is the
  // active/expanded one. Only fires when isActive flips true, which is
  // exactly the user gesture the perf split was designed around. Cached in
  // a process-wide Map so reopening or jumping between surfaces is instant.
  const { detail } = useTrackerDetail(isActive ? tracker.slug : null);

  // Auto-scroll into view when selected or featured by broadcast
  useEffect(() => {
    if ((isActive || isHovered) && rowRef.current) {
      rowRef.current.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [isActive, isHovered]);

  // detail is fetched-on-expand; results prime the shared cache so other
  // surfaces (broadcast lower-third, mobile carousel) have it ready.
  void detail;
  const { text: rawHeadline, lang: headlineLang } = localizedHeadline(locale, tracker.headline, tracker.headlineEs);
  const truncatedHeadline = rawHeadline
    ? rawHeadline.length > 120
      ? rawHeadline.slice(0, 120) + '…'
      : rawHeadline
    : null;

  if (isActive) {
    return (
      <div
        ref={rowRef}
        className={`cc-tracker-expanded${isLive && !isActive ? ' cc-tracker-live' : ''}`}
        data-tracker-slug={tracker.slug}
        data-domain={tracker.domain ?? ''}
        data-region={tracker.region ?? ''}
        style={{
          ...S.expandedRow,
          borderColor: `${color}50`,
          borderTopColor: color,
          background: `${color}0a`,
        }}
        onMouseEnter={() => onHover(tracker.slug)}
        onMouseLeave={() => onHover(null)}
      >
        <div style={S.expandedTop}>
          <div style={S.expandedIdent}>
            <span style={S.icon}>{tracker.icon || ''}</span>
            <div>
              <div style={S.expandedName}>{tracker.shortName}</div>
              <div style={{ ...S.expandedDateline, color }}>{dateline} · {tracker.region || ''}</div>
            </div>
          </div>
          <StatusBadge tracker={tracker} />
        </div>

        {truncatedHeadline && (
          <div style={{ ...S.headline, borderLeftColor: `${color}50` }}>
            <span style={{ color, fontWeight: 700, flexShrink: 0 }}>›</span>
            <span lang={headlineLang}>{truncatedHeadline}</span>
          </div>
        )}

        {tracker.latestEventMedia && expandedThumbUrl && (
          <div style={S.mediaThumbnail}>
            <img
              key={expandedThumbUrl}
              src={expandedThumbUrl}
              alt={showMediaThumb
                ? `Latest event image for ${tracker.shortName}`
                : `Map near ${tracker.shortName}`}
              style={S.mediaThumbnailImg}
              loading="lazy"
              referrerPolicy="no-referrer"
              onError={() => (showMediaThumb ? setMediaThumbFailed(true) : setTileThumbFailed(true))}
            />
            {showMediaThumb && (
              <span style={S.mediaThumbnailAttr}>
                {tracker.latestEventMedia.source} · T{tracker.latestEventMedia.tier}
              </span>
            )}
          </div>
        )}

        {tracker.topKpis.length > 0 && (
          <div className="cc-kpi-row" style={S.kpiRow}>
            {tracker.topKpis.map((k, i) => (
              <div key={i} style={S.kpiChip}>
                <span className="cc-kpi-value" style={S.kpiValue}>{k.value}</span>
                <span className="cc-kpi-label" style={S.kpiLabel}>{k.label}</span>
              </div>
            ))}
          </div>
        )}

        <div style={S.expandedActions}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span
              style={S.deselectBtn}
              onClick={e => { e.stopPropagation(); onSelect(null); }}
            >
              ✕ {t('cc.deselect', locale)}
            </span>
            <span
              style={{ ...S.followBtn, color: isFollowed ? '#f39c12' : 'var(--text-muted)' }}
              onClick={e => { e.stopPropagation(); onToggleFollow(tracker.slug); }}
              title={isFollowed ? t('sidebar.unfollow', locale) : t('sidebar.follow', locale)}
            >
              {isFollowed ? '★' : '☆'} {isFollowed ? t('status.following', locale) : t('status.follow', locale)}
            </span>
            <span
              style={{ ...S.compareBtn, color: isCompared ? 'var(--accent-blue, #58a6ff)' : 'var(--text-muted)' }}
              onClick={e => { e.stopPropagation(); onToggleCompare(tracker.slug); }}
              title={isCompared ? t('sidebar.removeFromComparison', locale) : t('sidebar.addToComparison', locale)}
            >
              {isCompared ? '◆' : '◇'} {isCompared ? t('cc.compare', locale) : t('cc.compare', locale)}
            </span>
          </div>
          <a
            ref={openLinkRef}
            href={href}
            className="cc-open-link"
            style={S.openLink}
            onClick={e => e.stopPropagation()}
          >
            {t('cc.openDashboard', locale)} →
          </a>
        </div>
      </div>
    );
  }

  // Collapsed: delegate to FeedRow
  return (
    <FeedRow
      tracker={tracker}
      isHovered={isHovered}
      isFollowed={isFollowed}
      isCompared={isCompared}
      isLive={isLive}
      isDimmed={false}
      basePath={basePath}
      locale={locale}
      onSelect={onSelect}
      onHover={onHover}
      onToggleFollow={onToggleFollow}
      onToggleCompare={onToggleCompare}
    />
  );
});

// ── StatusBadge ──

const StatusBadge = memo(function StatusBadge({ tracker, locale = 'en' }: { tracker: TrackerCardData; locale?: Locale }) {
  if (tracker.status === 'archived') {
    return <span style={S.badge('stale')}>{t('status.archived', locale)}</span>;
  }
  if (tracker.temporal === 'historical') {
    return <span style={S.badge('stale')}>{t('status.historical', locale)}</span>;
  }
  const { className } = computeFreshness(tracker.lastUpdated);
  const statusKey = className === 'fresh' ? 'status.fresh' : className === 'recent' ? 'status.recent' : 'status.stale';
  return (
    <span style={S.badge(className)} suppressHydrationWarning>
      {className === 'fresh' && <span style={S.freshDot} />}
      {t(statusKey as any, locale)}
    </span>
  );
});

// ── Series Strip ──

const SeriesStrip = memo(function SeriesStrip({
  group,
  basePath,
  activeTracker,
  hoveredTracker,
  onSelect,
  onHover,
  locale = 'en',
}: {
  group: import('../../../lib/tracker-directory-utils').TrackerGroup;
  locale?: Locale;
  basePath: string;
  activeTracker: string | null;
  hoveredTracker: string | null;
  onSelect: (slug: string | null) => void;
  onHover: (slug: string | null) => void;
}) {
  return (
    <div>
      <div style={S.seriesHeader}>
        <div style={S.seriesLine} />
        <span style={S.seriesLabel}>{group.label}</span>
        <div style={S.seriesLine} />
      </div>
      <div className="cc-series-strip" style={S.seriesStrip}>
        {group.trackers.map((t, i) => (
          <div key={t.slug} style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
            {i > 0 && <span style={S.seriesArrow}>→</span>}
            <a
              href={trackerHref(basePath, t.slug, locale)}
              style={{
                ...S.seriesCard(t.color || '#3498db', !!t.isHub),
                background: activeTracker === t.slug ? `${t.color || '#3498db'}15` : hoveredTracker === t.slug ? 'var(--bg-card-hover)' : 'var(--bg-card)',
                textDecoration: 'none',
                color: 'inherit',
              }}
              onClick={(e) => {
                if (isNewTabClick(e)) return;
                e.preventDefault();
                onSelect(activeTracker === t.slug ? null : t.slug);
              }}
              onMouseEnter={() => onHover(t.slug)}
              onMouseLeave={() => onHover(null)}
              onDoubleClick={() => { window.location.href = trackerHref(basePath, t.slug, locale); }}
            >
              <span style={{ fontSize: '0.8rem' }}>{t.icon || ''}</span>
              <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
                <span style={S.seriesCardName}>{t.shortName}</span>
                <span style={{ ...S.seriesCardYear, color: t.color || '#3498db' }}>
                  {t.startDate.slice(0, 4)}{t.endDate ? `–${t.endDate.slice(0, 4)}` : ''}
                </span>
              </div>
              {t.isHub && <span style={S.hubBadge}>HUB</span>}
            </a>
          </div>
        ))}
      </div>
    </div>
  );
});

// ── FeedList ──

interface FeedListProps {
  trackers: TrackerCardData[];
  followedSlugs: string[];
  /** Declared interests: in OPS + Relevance they form the bounded band (feed-buckets.ts). */
  interests: Interests;
  activeTracker: string | null;
  hoveredTracker: string | null;
  compareSlugs: string[];
  featuredSlug: string | null;
  basePath: string;
  locale: Locale;
  viewMode: ViewMode;
  onSelectTracker: (slug: string | null) => void;
  onHoverTracker: (slug: string | null) => void;
  onToggleFollow: (slug: string) => void;
  onToggleCompare: (slug: string) => void;
  isSearching: boolean;
  /** Render the list in the given order with no recency buckets (activity sort). */
  flat?: boolean;
}

const FeedList = memo(function FeedList({
  trackers,
  followedSlugs,
  interests,
  activeTracker,
  hoveredTracker,
  compareSlugs,
  featuredSlug,
  basePath,
  locale,
  viewMode,
  onSelectTracker,
  onHoverTracker,
  onToggleFollow,
  onToggleCompare,
  isSearching,
  flat = false,
}: FeedListProps) {
  const now = Date.now();
  const followed = useMemo(() => new Set(followedSlugs), [followedSlugs]);
  const compared = useMemo(() => new Set(compareSlugs), [compareSlugs]);

  const renderOne = (tracker: TrackerCardData, isDimmed: boolean) => {
    const isActive = activeTracker === tracker.slug;
    if (isActive) {
      return (
        <TrackerRow
          key={tracker.slug}
          tracker={tracker}
          basePath={basePath}
          isActive
          isHovered={hoveredTracker === tracker.slug}
          isFollowed={followed.has(tracker.slug)}
          isCompared={compared.has(tracker.slug)}
          isLive={featuredSlug === tracker.slug}
          onSelect={onSelectTracker}
          onHover={onHoverTracker}
          onToggleFollow={onToggleFollow}
          onToggleCompare={onToggleCompare}
          locale={locale}
        />
      );
    }
    return (
      <FeedRow
        key={tracker.slug}
        tracker={tracker}
        isHovered={hoveredTracker === tracker.slug}
        isFollowed={followed.has(tracker.slug)}
        isCompared={compared.has(tracker.slug)}
        isLive={featuredSlug === tracker.slug}
        isDimmed={isDimmed && !isSearching}
        basePath={basePath}
        locale={locale}
        onSelect={onSelectTracker}
        onHover={onHoverTracker}
        onToggleFollow={onToggleFollow}
        onToggleCompare={onToggleCompare}
      />
    );
  };

  if (trackers.length === 0) {
    return (
      <div style={{
        padding: '24px 12px',
        textAlign: 'center',
        fontFamily: "'JetBrains Mono', monospace",
        fontSize: '0.62rem',
        color: 'var(--text-muted)',
      }}>
        No trackers match.
      </div>
    );
  }

  // DOMAIN view: group by tracker.domain, no dim-older split.
  if (viewMode === 'domain') {
    const byDomain = new Map<string, TrackerCardData[]>();
    for (const tr of trackers) {
      const key = tr.domain ?? 'other';
      const arr = byDomain.get(key) ?? [];
      arr.push(tr);
      byDomain.set(key, arr);
    }
    return (
      <>
        {Array.from(byDomain.entries()).map(([domain, list]) => (
          <div key={domain}>
            <div className="cc-feed-group-divider" aria-label={domain.toUpperCase()}>
              {domain.toUpperCase()}
            </div>
            {list.map(tr => renderOne(tr, false))}
          </div>
        ))}
      </>
    );
  }

  // Activity sort: the order *is* the information; no recency buckets.
  if (flat) {
    return <>{trackers.map(tr => renderOne(tr, false))}</>;
  }

  // OPS view: followed → interest band (≤ INTEREST_BAND_MAX) → recent → older
  // (dimmed). Same order flatSlugs walks (both come from feed-buckets.ts).
  // No band while searching (like the hero card): bandMax 0 = legacy layout.
  const segments = feedSegments(bucketFeed(trackers, {
    followedSlugs, interests, now, ...(isSearching ? { bandMax: 0 } : {}),
  }));
  const bandLabel = t('interests.title', locale).toUpperCase();
  return (
    <>
      {segments.map((seg, i) => {
        if (seg.kind === 'divider') return <div key={`divider-${i}`} className="cc-feed-divider" />;
        if (seg.kind === 'band') {
          return (
            // aria-labelledby, not aria-label: the visible divider is the name, announced once.
            <div key="interest-band" role="group" aria-labelledby="cc-interest-band-label" data-testid="feed-interest-band">
              <div id="cc-interest-band-label" className="cc-feed-group-divider">{bandLabel}</div>
              {/* Older rows stay dimmed: the band lifts them, it does not make them fresh. */}
              {seg.rows.map(tr => renderOne(tr, isOlder(tr.lastUpdated, now)))}
            </div>
          );
        }
        return <Fragment key={seg.bucket}>{seg.rows.map(tr => renderOne(tr, seg.bucket === 'older'))}</Fragment>;
      })}
    </>
  );
});

// ── Main SidebarPanel ──

export default function SidebarPanel({
  trackers,
  basePath,
  activeTracker,
  hoveredTracker,
  followedSlugs,
  interests = EMPTY_INTERESTS,
  interestOptions,
  onToggleInterest,
  onClearInterests,
  interestsNudge,
  onDismissInterestsNudge,
  compareSlugs,
  liveCount,
  historicalCount,
  isMobile,
  onSelectTracker,
  onHoverTracker,
  onToggleFollow,
  onToggleCompare,
  locale = 'en',
  onToggleLocale,
  searchRef,
  viewMode,
  onChangeViewMode,
  geoExpandedKeys,
  onGeoExpandedKeysChange,
  onHoverGeoNode,
  onLeaveGeoNode,
  onClickGeoNode,
  activeGeoPath,
  featuredSlug,
}: Props) {
  const [searchQuery, setSearchQuery] = useState('');
  // Sidebar order: relevance (breaking/followed/activity/recency) or the raw
  // activity index (plan E7.H2). Remembered per browser.
  const [sortMode, setSortMode] = useState<'relevance' | 'activity'>('relevance');
  const [showInterests, setShowInterests] = useState(false);
  const activeInterestCount = interests.domains.length + interests.regions.length;
  // Read the saved choice after mount so server and first client render agree.
  useEffect(() => {
    try { if (localStorage.getItem('watchboard:sidebar-sort') === 'activity') setSortMode('activity'); } catch { /* private mode */ }
  }, []);
  const changeSort = useCallback((m: 'relevance' | 'activity') => {
    setSortMode(m);
    try { localStorage.setItem('watchboard:sidebar-sort', m); } catch { /* private mode */ }
  }, []);

  const filtered = useMemo(
    () => filterTrackers(trackers, null, searchQuery),
    [trackers, searchQuery],
  );

  const sortedFiltered = useMemo(
    () => sortMode === 'activity' ? sortByActivity(filtered) : sortByRelevance(filtered, followedSlugs, interests),
    [filtered, followedSlugs, interests, sortMode],
  );

  const groups = useMemo(() => groupTrackers(sortedFiltered), [sortedFiltered]);

  const heroTracker = useMemo(
    () => selectHeroTracker(trackers, followedSlugs, interests),
    [trackers, followedSlugs, interests],
  );

  // Arrow-key order = FeedList's visible order in every layout (OPS with the
  // interest band, flat Activity, DOMAIN groups). Geographic view returns
  // early in handleKeyDown. `isSearching` is declared further down, so
  // derive it from searchQuery here with the same expression.
  const searching = searchQuery.trim().length > 0;
  const flatSlugs = useMemo(
    () => feedOrder(sortedFiltered, {
      followedSlugs,
      interests,
      now: Date.now(),
      layout: feedLayout(viewMode || 'operations', sortMode),
      ...(searching ? { bandMax: 0 } : {}),
    }).map(t => t.slug),
    [sortedFiltered, followedSlugs, interests, viewMode, sortMode, searching],
  );

  // Auto-scroll the broadcast-featured tracker row into view when it changes
  useEffect(() => {
    if (!featuredSlug) return;
    const el = document.querySelector<HTMLElement>(
      `.cc-sidebar [data-tracker-slug="${featuredSlug}"]`,
    );
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [featuredSlug]);

  const handleKeyDown = useCallback((e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      onSelectTracker(null);
      return;
    }
    // Skip arrow-key nav in geographic mode — the geo tree's visible order
    // differs from flatSlugs (OPS/DOMAIN grouping), so indexing would jump
    // unpredictably. Leave nav to mouse/click in geo view.
    if (viewMode === 'geographic' && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      return;
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const currentIdx = activeTracker ? flatSlugs.indexOf(activeTracker) : -1;
      let nextIdx: number;
      if (e.key === 'ArrowDown') {
        nextIdx = currentIdx < flatSlugs.length - 1 ? currentIdx + 1 : 0;
      } else {
        nextIdx = currentIdx > 0 ? currentIdx - 1 : flatSlugs.length - 1;
      }
      onSelectTracker(flatSlugs[nextIdx]);
    }
    // Enter opens the selected tracker, in the page's locale — unless the
    // focus is on a link or button, which handles its own Enter (a row's link
    // selects its tracker; navigating to the previous one would be wrong).
    const target = e.target as HTMLElement | null;
    if (e.key === 'Enter' && activeTracker && !target?.closest?.('a, button')) {
      window.location.href = trackerHref(basePath, activeTracker, locale);
    }
  }, [activeTracker, flatSlugs, onSelectTracker, basePath, viewMode, locale]);

  const isSearching = searchQuery.trim().length > 0;

  return (
    <div className="cc-sidebar-inner" style={S.sidebar} onKeyDown={handleKeyDown} tabIndex={-1} data-interests-nudge={interestsNudge ?? 'hide'}>
      {!isMobile && (
        <div style={S.header}>
          <div style={S.headerLeft}>
            <span style={S.brand}>WATCHBOARD</span>
            <span style={S.classification}>OSINT</span>
            <a
              href="https://github.com/ArtemioPadilla/watchboard"
              target="_blank"
              rel="noopener noreferrer"
              style={S.headerIconBtn}
              title={t('sidebar.viewOnGithub', locale)}
              aria-label={t('sidebar.viewOnGithub', locale)}
            >
              <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor"><path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0016 8c0-4.42-3.58-8-8-8z"/></svg>
            </a>
            <a
              href="https://github.com/sponsors/ArtemioPadilla"
              target="_blank"
              rel="noopener noreferrer"
              style={S.supportBtn}
              title={t('sidebar.supportProject', locale)}
              aria-label={t('sidebar.supportProject', locale)}
            >
              <svg width="12" height="12" viewBox="0 0 16 16" fill="currentColor"><path d="M4.25 2.5c-1.336 0-2.75 1.164-2.75 3 0 2.15 1.58 4.144 3.365 5.682A20.565 20.565 0 008 13.393a20.561 20.561 0 003.135-2.211C12.92 9.644 14.5 7.65 14.5 5.5c0-1.836-1.414-3-2.75-3-1.373 0-2.609.986-3.029 2.456a.749.749 0 01-1.442 0C6.859 3.486 5.623 2.5 4.25 2.5zM8 14.25l-.345.666-.002-.001-.006-.003-.018-.01a7.643 7.643 0 01-.31-.17 22.075 22.075 0 01-3.434-2.414C2.045 10.731 0 8.35 0 5.5 0 2.836 2.086 1 4.25 1 5.797 1 7.153 1.802 8 3.02 8.847 1.802 10.203 1 11.75 1 13.914 1 16 2.836 16 5.5c0 2.85-2.045 5.231-3.885 6.818a22.08 22.08 0 01-3.744 2.584l-.018.01-.006.003h-.002L8 14.25z"/></svg>
              <span>{t('sidebar.support', locale)}</span>
            </a>
          </div>
          <div style={S.headerRight}>
            {compareSlugs.length > 0 && (
              <span style={S.compareBadge}>
                {compareSlugs.length} {t('sidebar.cmp', locale)}
              </span>
            )}
            <span style={S.liveIndicator}>● {liveCount} {t('cc.live', locale)}</span>
            <span style={S.histCount}>{historicalCount} {t('cc.hist', locale)}</span>
            {onToggleLocale && (
              <button
                type="button"
                onClick={onToggleLocale}
                style={S.langBtn}
                title={t('sidebar.changeLanguage', locale)}
                // The title is localised, so it changes under any test that
                // clicks this. The test id is the stable handle.
                data-testid="language-toggle"
              >
                {SUPPORTED_LOCALES.map((loc, i) => (
                  <span key={loc}>
                    {i > 0 && <span style={{ opacity: 0.3 }}>/</span>}
                    {/* 0.6, not 0.4: the inactive codes were 3.4:1 (A11Y-05) */}
                    <span style={{ opacity: locale === loc ? 1 : 0.6 }}>{loc.toUpperCase()}</span>
                  </span>
                ))}
              </button>
            )}
          </div>
        </div>
      )}

      {/* Search */}
      <div style={S.searchWrap}>
        <span style={S.searchIcon}>&gt;_</span>
        <input
          ref={searchRef}
          type="text"
          className="cc-search-input"
          placeholder={t('cc.search', locale)}
          value={searchQuery}
          onChange={e => setSearchQuery(e.target.value)}
          style={S.searchInput}
          onFocus={e => { e.currentTarget.style.borderColor = 'var(--accent-blue)'; }}
          onBlur={e => { e.currentTarget.style.borderColor = ''; }}
          aria-label={t('sidebar.searchTrackers', locale)}
        />
      </div>

      {/* View mode toggle */}
      {onChangeViewMode && (
        <ViewModeToggle mode={viewMode || 'operations'} onChange={onChangeViewMode} />
      )}

      {/* Sort order (E7) */}
      <div className="cc-sort-toggle">
        <div className="cc-sort-group" role="radiogroup" aria-label={t('sidebar.sortBy', locale)} data-testid="sidebar-sort">
          <span className="cc-sort-label">{t('sidebar.sortBy', locale)}</span>
          {(['relevance', 'activity'] as const).map(m => (
            <button
              key={m}
              type="button"
              role="radio"
              aria-checked={sortMode === m}
              className={`cc-sort-option${sortMode === m ? ' active' : ''}`}
              onClick={() => changeSort(m)}
              data-sort={m}
            >
              {t(m === 'relevance' ? 'sidebar.sortRelevance' : 'sidebar.sortActivity', locale)}
            </button>
          ))}
        </div>
        {/* Declared interests (spec 2026-09-22): outside the radiogroup, it is a disclosure, not a sort mode. */}
        {onToggleInterest && interestOptions && (
          <button
            type="button"
            className={`cc-sort-option cc-interests-toggle${activeInterestCount > 0 ? ' active' : ''}`}
            aria-expanded={showInterests}
            aria-controls="cc-interest-chips"
            onClick={() => {
              if (!showInterests) onDismissInterestsNudge?.();
              setShowInterests(v => !v);
            }}
            data-testid="sidebar-interests-toggle"
          >
            {t('interests.button', locale)}
            {activeInterestCount > 0 && ` · ${t('interests.active', locale).replace('{n}', String(activeInterestCount))}`}
          </button>
        )}
      </div>
      {interestsNudge === 'show' && onToggleInterest && interestOptions && (
        <div className="cc-interests-nudge" role="note" data-testid="interests-nudge">
          <span className="cc-interests-nudge-text">{t('interests.nudge', locale)}</span>
          <button
            type="button"
            className="cc-sort-option"
            data-testid="interests-nudge-pick"
            onClick={() => {
              // The band only exists in OPS + Relevance (feedLayout); a visitor whose
              // saved view is Activity/DOMAIN/GEOGRAPHIC would otherwise see no effect.
              if (sortMode !== 'relevance') changeSort('relevance');
              if ((viewMode || 'operations') !== 'operations') onChangeViewMode?.('operations');
              setShowInterests(true);
              onDismissInterestsNudge?.();
            }}
          >
            {t('interests.nudgePick', locale)}
          </button>
          <button
            type="button"
            className="cc-sort-option"
            data-testid="interests-nudge-dismiss"
            aria-label={t('interests.nudgeDismiss', locale)}
            title={t('interests.nudgeDismiss', locale)}
            onClick={() => onDismissInterestsNudge?.()}
          >
            ×
          </button>
        </div>
      )}
      {onToggleInterest && interestOptions && (
        <div id="cc-interest-chips" hidden={!showInterests}>
          {showInterests && (
            <InterestChips
              compact
              interests={interests}
              options={interestOptions}
              locale={locale}
              onToggle={onToggleInterest}
              onClear={onClearInterests}
            />
          )}
        </div>
      )}

      {/* Hero — hidden during search */}
      {!isSearching && heroTracker && (
        <HeroCard
          tracker={heroTracker}
          isBroadcastFeatured={featuredSlug === heroTracker.slug}
          basePath={basePath}
          locale={locale}
          onSelect={onSelectTracker}
        />
      )}

      {/* Tracker list */}
      <div style={S.list} data-testid="sidebar-feed">
        {(viewMode || 'operations') === 'geographic' ? (
          <GeoAccordion
            trackers={filtered}
            basePath={basePath}
            activeTracker={activeTracker}
            onSelectTracker={onSelectTracker}
            onHoverTracker={onHoverTracker}
            expandedKeys={geoExpandedKeys}
            onExpandedKeysChange={onGeoExpandedKeysChange}
            onHoverGeoNode={onHoverGeoNode}
            onLeaveGeoNode={onLeaveGeoNode}
            onClickGeoNode={onClickGeoNode}
            activeGeoPath={activeGeoPath}
            locale={locale}
          />
        ) : (
          <FeedList
            trackers={sortedFiltered}
            followedSlugs={followedSlugs}
            interests={interests}
            activeTracker={activeTracker}
            hoveredTracker={hoveredTracker}
            compareSlugs={compareSlugs}
            featuredSlug={featuredSlug ?? null}
            basePath={basePath}
            locale={locale}
            viewMode={(viewMode || 'operations') as ViewMode}
            flat={sortMode === 'activity'}
            onSelectTracker={onSelectTracker}
            onHoverTracker={onHoverTracker}
            onToggleFollow={onToggleFollow}
            onToggleCompare={onToggleCompare}
            isSearching={isSearching}
          />
        )}
      </div>

      {/* Footer */}
      <div className="cc-footer" style={S.footer}>
        <span>{t('sidebar.version', locale)}</span>
        <div style={S.footerLinks}>
          <a href={`${basePath}metrics/`} style={S.footerLink}>{t('footer.status', locale)}</a>
          <span style={S.footerSep}>·</span>
          <a href={`${basePath}about/`} style={S.footerLink}>{t('footer.about', locale)}</a>
          <span style={S.footerSep}>·</span>
          <a href={`${basePath}vote/`} style={S.footerLink} title={t('footer.voteTitle', locale)} data-footer-link="vote">{t('footer.vote', locale)}</a>
          <span style={S.footerSep}>·</span>
          <a href="https://github.com/ArtemioPadilla/watchboard" target="_blank" rel="noopener noreferrer" style={S.footerLink}>GitHub</a>
        </div>
      </div>
    </div>
  );
}

// ── Styles ──

const S = {
  sidebar: {
    display: 'flex',
    flexDirection: 'column' as const,
    height: '100%',
    overflow: 'hidden',
    background: 'var(--bg-primary)',
  } as CSSProperties,

  header: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: '8px 12px',
    borderBottom: '1px solid var(--border)',
    background: 'rgba(22,27,34,0.5)',
    flexShrink: 0,
  } as CSSProperties,

  headerLeft: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
  } as CSSProperties,

  brand: {
    fontFamily: "'JetBrains Mono', monospace",
    fontSize: '0.72rem',
    fontWeight: 700,
    color: 'var(--accent-blue)',
    letterSpacing: '0.08em',
  } as CSSProperties,

  classification: {
    fontFamily: "'JetBrains Mono', monospace",
    fontSize: '0.5rem',
    color: 'var(--accent-green)',
    background: 'rgba(46,204,113,0.08)',
    padding: '1px 6px',
    borderRadius: 3,
    border: '1px solid rgba(46,204,113,0.15)',
    letterSpacing: '0.08em',
  } as CSSProperties,

  headerIconBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    color: 'var(--text-muted)',
    opacity: 0.7,
    transition: 'opacity 0.15s, color 0.15s',
    textDecoration: 'none',
  } as CSSProperties,

  supportBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 3,
    padding: '2px 6px',
    borderRadius: 3,
    border: '1px solid rgba(219,39,119,0.25)',
    background: 'rgba(219,39,119,0.06)',
    // pink-400, not #db2777: 6.8:1 on this background instead of 3.9:1 (A11Y-05)
    color: '#f472b6',
    fontFamily: "'JetBrains Mono', monospace",
    fontSize: '0.46rem',
    fontWeight: 600,
    letterSpacing: '0.04em',
    textDecoration: 'none',
    cursor: 'pointer',
    transition: 'background 0.15s, border-color 0.15s',
  } as CSSProperties,

  headerRight: {
    display: 'flex',
    alignItems: 'center',
    gap: '10px',
    fontFamily: "'JetBrains Mono', monospace",
    fontSize: '0.56rem',
  } as CSSProperties,

  liveIndicator: {
    color: 'var(--accent-green)',
  } as CSSProperties,

  histCount: {
    color: 'var(--text-muted)',
  } as CSSProperties,

  langBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 2,
    padding: '2px 5px',
    border: '1px solid var(--border)',
    borderRadius: 3,
    background: 'transparent',
    cursor: 'pointer',
    fontFamily: "'JetBrains Mono', monospace",
    fontSize: '0.48rem',
    fontWeight: 600,
    color: 'var(--text-primary)',
    letterSpacing: '0.04em',
  } as CSSProperties,

  searchWrap: {
    position: 'relative' as const,
    padding: '8px 12px',
    flexShrink: 0,
  } as CSSProperties,

  searchIcon: {
    position: 'absolute' as const,
    left: 22,
    top: '50%',
    transform: 'translateY(-50%)',
    fontFamily: "'JetBrains Mono', monospace",
    fontSize: '0.65rem',
    color: 'var(--accent-blue)',
    opacity: 0.7,
    pointerEvents: 'none' as const,
  } as CSSProperties,

  searchInput: {
    width: '100%',
    padding: '6px 10px 6px 30px',
    background: 'var(--bg-secondary)',
    border: '1px solid var(--border)',
    borderRadius: 5,
    color: 'var(--text-primary)',
    fontFamily: "'JetBrains Mono', monospace",
    fontSize: '0.65rem',
    outline: 'none',
    transition: 'border-color 0.2s',
    boxSizing: 'border-box' as const,
  } as CSSProperties,

  list: {
    flex: 1,
    overflowY: 'auto' as const,
    padding: '4px 0',
    scrollbarWidth: 'thin' as const,
    scrollbarColor: 'var(--border) transparent',
  } as CSSProperties,

  icon: {
    fontSize: '0.9rem',
    lineHeight: 1,
    flexShrink: 0,
  } as CSSProperties,

  freshDot: {
    width: 4,
    height: 4,
    background: 'var(--accent-green)',
    borderRadius: '50%',
    flexShrink: 0,
    boxShadow: '0 0 4px rgba(46,204,113,0.5)',
    animation: 'pulse 2s ease-in-out infinite',
  } as CSSProperties,

  // Expanded row
  expandedRow: {
    margin: '2px 8px',
    padding: '10px',
    border: '1px solid',
    borderTop: '2px solid',
    borderRadius: 6,
    transition: 'all 0.2s',
  } as CSSProperties,

  expandedTop: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
  } as CSSProperties,

  expandedIdent: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
  } as CSSProperties,

  expandedName: {
    fontFamily: "'DM Sans', sans-serif",
    fontSize: '0.85rem',
    fontWeight: 700,
    color: 'var(--text-primary)',
    lineHeight: 1.2,
  } as CSSProperties,

  expandedDateline: {
    fontFamily: "'JetBrains Mono', monospace",
    fontSize: '0.5rem',
    fontWeight: 500,
    letterSpacing: '0.08em',
    marginTop: 2,
  } as CSSProperties,

  headline: {
    display: 'flex',
    gap: '6px',
    padding: '6px 8px',
    borderLeft: '2px solid',
    borderRadius: '0 4px 4px 0',
    fontFamily: "'DM Sans', sans-serif",
    fontSize: '0.72rem',
    color: 'var(--text-secondary)',
    lineHeight: 1.4,
    marginTop: 8,
  } as CSSProperties,

  mediaThumbnail: {
    position: 'relative' as const,
    width: '100%',
    height: 52,
    overflow: 'hidden',
    borderRadius: 4,
    marginTop: 8,
    background: 'var(--bg-secondary)',
    border: '1px solid var(--border)',
  } as CSSProperties,

  mediaThumbnailImg: {
    width: '100%',
    height: '100%',
    objectFit: 'cover' as const,
    display: 'block',
  } as CSSProperties,

  mediaThumbnailAttr: {
    position: 'absolute' as const,
    bottom: 3,
    right: 3,
    fontFamily: "'JetBrains Mono', monospace",
    fontSize: '0.4rem',
    color: 'rgba(255, 255, 255, 0.8)',
    background: 'rgba(0, 0, 0, 0.6)',
    padding: '1px 5px',
    borderRadius: 2,
    letterSpacing: '0.05em',
  } as CSSProperties,

  kpiRow: {
    display: 'flex',
    gap: '5px',
    marginTop: 8,
  } as CSSProperties,

  kpiChip: {
    display: 'flex',
    flexDirection: 'column' as const,
    gap: 1,
    padding: '3px 6px',
    background: 'var(--bg-secondary)',
    border: '1px solid var(--border)',
    borderRadius: 4,
  } as CSSProperties,

  kpiValue: {
    fontFamily: "'JetBrains Mono', monospace",
    fontSize: '0.68rem',
    fontWeight: 600,
    color: 'var(--text-primary)',
    whiteSpace: 'nowrap' as const,
  } as CSSProperties,

  kpiLabel: {
    fontFamily: "'JetBrains Mono', monospace",
    fontSize: '0.42rem',
    color: 'var(--text-muted)',
    textTransform: 'uppercase' as const,
    letterSpacing: '0.05em',
    whiteSpace: 'nowrap' as const,
  } as CSSProperties,

  expandedActions: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 8,
    paddingTop: 6,
    borderTop: '1px solid var(--border)',
  } as CSSProperties,

  deselectBtn: {
    fontFamily: "'JetBrains Mono', monospace",
    fontSize: '0.52rem',
    color: 'var(--text-muted)',
    cursor: 'pointer',
    opacity: 0.6,
    transition: 'opacity 0.2s',
    letterSpacing: '0.04em',
  } as CSSProperties,

  followBtn: {
    fontFamily: "'JetBrains Mono', monospace",
    fontSize: '0.52rem',
    cursor: 'pointer',
    opacity: 0.8,
    transition: 'color 0.2s',
    letterSpacing: '0.04em',
    userSelect: 'none' as const,
  } as CSSProperties,

  compareBtn: {
    fontFamily: "'JetBrains Mono', monospace",
    fontSize: '0.52rem',
    cursor: 'pointer',
    opacity: 0.8,
    transition: 'color 0.2s',
    letterSpacing: '0.04em',
    userSelect: 'none' as const,
  } as CSSProperties,

  compareBadge: {
    fontFamily: "'JetBrains Mono', monospace",
    fontSize: '0.5rem',
    fontWeight: 600,
    color: 'var(--accent-blue, #58a6ff)',
    background: 'rgba(88,166,255,0.1)',
    border: '1px solid rgba(88,166,255,0.25)',
    borderRadius: 3,
    padding: '1px 5px',
    letterSpacing: '0.06em',
  } as CSSProperties,

  openLink: {
    fontFamily: "'JetBrains Mono', monospace",
    fontSize: '0.58rem',
    color: 'var(--accent-blue)',
    textDecoration: 'none',
    fontWeight: 600,
    letterSpacing: '0.04em',
  } as CSSProperties,

  badge: (className: string): CSSProperties => {
    const colors: Record<string, { bg: string; fg: string; border: string }> = {
      fresh: { bg: 'rgba(46,204,113,0.1)', fg: 'var(--accent-green)', border: 'rgba(46,204,113,0.25)' },
      recent: { bg: 'rgba(243,156,18,0.1)', fg: 'var(--accent-amber)', border: 'rgba(243,156,18,0.25)' },
      stale: { bg: 'rgba(148,152,168,0.1)', fg: 'var(--text-muted)', border: 'var(--border)' },
    };
    const c = colors[className] || colors.stale;
    return {
      display: 'flex',
      alignItems: 'center',
      gap: '4px',
      fontFamily: "'JetBrains Mono', monospace",
      fontSize: '0.48rem',
      fontWeight: 600,
      textTransform: 'uppercase',
      letterSpacing: '0.06em',
      padding: '2px 6px',
      borderRadius: 3,
      whiteSpace: 'nowrap',
      background: c.bg,
      color: c.fg,
      border: `1px solid ${c.border}`,
    };
  },

  // Series strip styles
  seriesHeader: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    padding: '8px 12px 4px',
    marginTop: 8,
  } as CSSProperties,

  seriesLine: {
    flex: 1,
    height: 1,
    background: 'var(--border)',
  } as CSSProperties,

  seriesLabel: {
    fontFamily: "'JetBrains Mono', monospace",
    fontSize: '0.48rem',
    fontWeight: 600,
    textTransform: 'uppercase' as const,
    letterSpacing: '0.1em',
    color: 'var(--text-muted)',
    whiteSpace: 'nowrap' as const,
  } as CSSProperties,

  seriesStrip: {
    display: 'flex',
    gap: '4px',
    overflowX: 'auto' as const,
    padding: '4px 12px 8px',
    scrollbarWidth: 'thin' as const,
    scrollbarColor: 'var(--border) transparent',
  } as CSSProperties,

  seriesArrow: {
    fontFamily: "'JetBrains Mono', monospace",
    fontSize: '0.6rem',
    color: 'var(--text-muted)',
    opacity: 0.3,
    flexShrink: 0,
  } as CSSProperties,

  seriesCard: (color: string, isHub: boolean): CSSProperties => ({
    display: 'flex',
    alignItems: 'center',
    gap: '5px',
    padding: '4px 8px',
    border: `1px solid ${isHub ? color + '40' : 'var(--border)'}`,
    borderRadius: 5,
    cursor: 'pointer',
    transition: 'all 0.15s',
    flexShrink: 0,
    borderTop: `2px solid ${color}80`,
  }),

  seriesCardName: {
    fontFamily: "'DM Sans', sans-serif",
    fontSize: '0.7rem',
    fontWeight: 600,
    color: 'var(--text-primary)',
    whiteSpace: 'nowrap' as const,
    lineHeight: 1.2,
  } as CSSProperties,

  seriesCardYear: {
    fontFamily: "'JetBrains Mono', monospace",
    fontSize: '0.45rem',
    letterSpacing: '0.06em',
    marginTop: 1,
  } as CSSProperties,

  hubBadge: {
    fontFamily: "'JetBrains Mono', monospace",
    fontSize: '0.38rem',
    fontWeight: 600,
    textTransform: 'uppercase' as const,
    letterSpacing: '0.06em',
    padding: '1px 3px',
    borderRadius: 2,
    background: 'rgba(52,152,219,0.15)',
    color: 'var(--accent-blue)',
    border: '1px solid rgba(52,152,219,0.3)',
    flexShrink: 0,
  } as CSSProperties,

  footer: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: '6px 12px',
    borderTop: '1px solid var(--border)',
    fontFamily: "'JetBrains Mono', monospace",
    fontSize: '0.52rem',
    // No opacity: at 0.5 the text and the links measured 2.3:1 (A11Y-05);
    // --text-muted alone is 6.1:1 and still reads as secondary.
    color: 'var(--text-muted)',
    flexShrink: 0,
  } as CSSProperties,

  footerLinks: {
    display: 'flex',
    alignItems: 'center',
    // Four links (Vote joined them, VT-01): in es/fr they can outgrow a narrow
    // sidebar, so they wrap as whole words instead of breaking inside a label.
    flexWrap: 'wrap',
    justifyContent: 'flex-end',
    gap: '2px 6px',
  } as CSSProperties,

  footerLink: {
    color: 'var(--accent-blue)',
    textDecoration: 'none',
    whiteSpace: 'nowrap',
  } as CSSProperties,

  footerSep: {
    color: 'var(--text-muted)',
  } as CSSProperties,
};
