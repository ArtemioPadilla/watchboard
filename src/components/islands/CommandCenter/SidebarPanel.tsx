import { useState, useMemo, useCallback, useRef, useEffect, memo, Fragment } from 'react';
import type { CSSProperties } from 'react';
import {
  type TrackerCardData,
  filterTrackers,
  computeFreshness,
  buildDateline,
} from '../../../lib/tracker-directory-utils';
import { domainLabel, t, tf, trackerHref, type Locale, type TranslationKey } from '../../../i18n/translations';
import { localizedHeadline } from '../../../lib/fallback-lang';
import { clipAtWord } from '../../../lib/event-page';
import { loadTopicNames, type TopicNames } from '../../../lib/topic-names';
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
import { cardMapUrls, thumbReferrerPolicy } from '../../../lib/map-tile';
import { scrollWithin } from '../../../lib/scroll-within';
import { TOPIC_FALLBACK_COLOR } from '../../../lib/home-globe-colors';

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
  isMobile?: boolean;
  onSelectTracker: (slug: string | null) => void;
  onHoverTracker: (slug: string | null) => void;
  onToggleFollow: (slug: string) => void;
  onToggleCompare: (slug: string) => void;
  locale?: import('../../../i18n/translations').Locale;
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
  const color = tracker.color || TOPIC_FALLBACK_COLOR;
  const dateline = buildDateline(tracker, locale);
  const href = trackerHref(basePath, tracker.slug, locale);
  const rowRef = useRef<HTMLDivElement>(null);
  const openLinkRef = useRef<HTMLAnchorElement>(null);

  // Selected from the keyboard (Enter on the feed row's link, which this card
  // replaced): focus "Open dashboard", so the next Enter navigates (round 2, #7).
  useEffect(() => {
    if (isActive && takeOpenLinkFocus(tracker.slug)) openLinkRef.current?.focus();
  }, [isActive, tracker.slug]);

  // Expanded-row thumbnail fallback: event media → static map → OSM tile → hidden.
  const [mediaThumbFailed, setMediaThumbFailed] = useState(false);
  const [tileThumbStep, setTileThumbStep] = useState(0);
  const showMediaThumb = !!tracker.latestEventMedia && !mediaThumbFailed;
  const tileThumbUrl: string | undefined = cardMapUrls(tracker)[tileThumbStep];
  const expandedThumbUrl = showMediaThumb ? tracker.latestEventMedia!.url : tileThumbUrl;

  // Lazy-fetch detail (es translations, full digest) when this row is the
  // active/expanded one. Only fires when isActive flips true, which is
  // exactly the user gesture the perf split was designed around. Cached in
  // a process-wide Map so reopening or jumping between surfaces is instant.
  const { detail } = useTrackerDetail(isActive ? tracker.slug : null);

  // Auto-scroll into view when selected or featured by broadcast
  useEffect(() => {
    if ((isActive || isHovered) && rowRef.current) {
      scrollWithin(rowRef.current);
    }
  }, [isActive, isHovered]);

  // detail is fetched-on-expand; results prime the shared cache so other
  // surfaces (broadcast lower-third, mobile carousel) have it ready.
  void detail;
  const { text: rawHeadline, lang: headlineLang } = localizedHeadline(locale, tracker.headline, tracker.headlineEs);
  const truncatedHeadline = rawHeadline ? clipAtWord(rawHeadline, 120) : null;

  if (isActive) {
    return (
      <div
        ref={rowRef}
        className={`cc-tracker-expanded${isLive && !isActive ? ' cc-tracker-live' : ''}`}
        data-tracker-slug={tracker.slug}
        data-domain={tracker.domain ?? ''}
        data-region={tracker.region ?? ''}
        onMouseEnter={() => onHover(tracker.slug)}
        onMouseLeave={() => onHover(null)}
      >
        <div className="cc-sel-head">
          <span style={S.icon} aria-hidden="true">{tracker.icon || ''}</span>
          <div>
            {/* The dot is the topic's colour, the one its marker has on the globe. */}
            <div className="cc-sel-name"><span className="cc-sel-dot" style={{ background: color }} aria-hidden="true" />{tracker.shortName}</div>
            <div className="cc-sel-when">
              {[dateline, tracker.region && t(`region.${tracker.region}` as TranslationKey, locale)].filter(Boolean).join(' · ')}
              <StatusBadge tracker={tracker} locale={locale} />
            </div>
          </div>
          <button
            type="button"
            className="wb-pill wb-pill--icon cc-sel-close"
            onClick={e => { e.stopPropagation(); onSelect(null); }}
            aria-label={t('cc.deselect', locale)}
            title={t('cc.deselect', locale)}
          >
            ×
          </button>
        </div>

        {truncatedHeadline && <p className="cc-sel-headline" lang={headlineLang}>{truncatedHeadline}</p>}

        {tracker.latestEventMedia && expandedThumbUrl && (
          <div style={S.mediaThumbnail}>
            <img
              key={expandedThumbUrl}
              src={expandedThumbUrl}
              alt={showMediaThumb
                ? tf('cc.latestImage', locale, { name: tracker.shortName })
                : tf('cc.mapNear', locale, { name: tracker.shortName })}
              style={S.mediaThumbnailImg}
              loading="lazy"
              referrerPolicy={thumbReferrerPolicy(expandedThumbUrl)}
              onError={() => (showMediaThumb ? setMediaThumbFailed(true) : setTileThumbStep((n) => n + 1))}
            />
            {showMediaThumb && (
              <span style={S.mediaThumbnailAttr}>
                {tracker.latestEventMedia.source} · T{tracker.latestEventMedia.tier}
              </span>
            )}
          </div>
        )}

        {tracker.topKpis.length > 0 && (
          <div className="cc-kpi-row">
            {tracker.topKpis.map((k, i) => (
              <div key={i}>
                <span className="cc-kpi-value">{k.value}</span>
                <span className="cc-kpi-label">{k.label}</span>
              </div>
            ))}
          </div>
        )}

        <div className="cc-sel-actions">
          <button
            type="button"
            className="wb-pill"
            aria-pressed={isFollowed}
            onClick={e => { e.stopPropagation(); onToggleFollow(tracker.slug); }}
            title={isFollowed ? t('sidebar.unfollow', locale) : t('sidebar.follow', locale)}
          >
            {isFollowed ? '★' : '☆'} {isFollowed ? t('status.following', locale) : t('status.follow', locale)}
          </button>
          <button
            type="button"
            className="wb-pill"
            aria-pressed={isCompared}
            onClick={e => { e.stopPropagation(); onToggleCompare(tracker.slug); }}
            title={isCompared ? t('sidebar.removeFromComparison', locale) : t('sidebar.addToComparison', locale)}
          >
            {isCompared ? '◆' : '◇'} {t('cc.compare', locale)}
          </button>
          <a
            ref={openLinkRef}
            href={href}
            className="wb-pill cc-open-link"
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
    return <span className="cc-state">{t('status.archived', locale)}</span>;
  }
  if (tracker.temporal === 'historical') {
    return <span className="cc-state">{t('status.historical', locale)}</span>;
  }
  const { className } = computeFreshness(tracker.lastUpdated, locale);
  const statusKey = className === 'fresh' ? 'status.fresh' : className === 'recent' ? 'status.recent' : 'status.stale';
  return (
    <span className={className === 'fresh' ? 'cc-live' : 'cc-state'} suppressHydrationWarning>
      {t(statusKey as any, locale)}
    </span>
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
        isDimmed={isDimmed}
        showEvents={flat}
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
      <div className="cc-feed-none">{t('cc.searchNone', locale)}</div>
    );
  }

  // DOMAIN view: group by tracker.domain, no dim-older split.
  if (viewMode === 'domain' && !isSearching) {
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
            <div className="cc-feed-group-divider" aria-label={domainLabel(domain, locale)}>
              {domainLabel(domain as never, locale)}
            </div>
            {list.map(tr => renderOne(tr, false))}
          </div>
        ))}
      </>
    );
  }

  // Activity sort, or the best match first: the order *is* the information; no buckets.
  if (flat || isSearching) {
    return <>{trackers.map(tr => renderOne(tr, false))}</>;
  }

  // OPS view: followed → interest band (≤ INTEREST_BAND_MAX) → recent → older
  // (dimmed). Same order flatSlugs walks (both come from feed-buckets.ts).
  const segments = feedSegments(bucketFeed(trackers, { followedSlugs, interests, now }));
  const bandLabel = t('interests.title', locale);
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
  isMobile,
  onSelectTracker,
  onHoverTracker,
  onToggleFollow,
  onToggleCompare,
  locale = 'en',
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
  // Every name the topics go by, asked for when the reader comes to the box.
  const [names, setNames] = useState<ReadonlyMap<string, TopicNames>>();
  const askNames = useCallback(() => {
    void loadTopicNames(basePath).then((list) => setNames(new Map(list.map((n) => [n.slug, n]))));
  }, [basePath]);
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

  const sortedFiltered = useMemo(
    () => filterTrackers(sortMode === 'activity' ? sortByActivity(trackers) : sortByRelevance(trackers, followedSlugs, interests), null, searchQuery, names),
    [trackers, searchQuery, names, followedSlugs, interests, sortMode],
  );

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
      layout: searching ? 'flat' : feedLayout(viewMode || 'operations', sortMode),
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
      scrollWithin(el);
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
      {/* Search */}
      <div className="cc-search">
        <input
          ref={searchRef}
          type="text"
          className="cc-search-input"
          placeholder={t('cc.search', locale)}
          value={searchQuery}
          onFocus={askNames}
          onChange={e => setSearchQuery(e.target.value)}
          aria-label={t('sidebar.searchTrackers', locale)}
        />
      </div>

      {/* View mode toggle */}
      {onChangeViewMode && (
        <div className="cc-feed-tabrow">
          <ViewModeToggle mode={viewMode || 'operations'} onChange={onChangeViewMode} />
          {compareSlugs.length > 0 && (
            <span className="cc-compare-count" role="status">{t('compare.comparing', locale)} {compareSlugs.length}</span>
          )}
        </div>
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
              className={`wb-pill cc-sort-option${sortMode === m ? ' active' : ''}`}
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
            className={`wb-pill cc-sort-option cc-interests-toggle${activeInterestCount > 0 ? ' active' : ''}`}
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
            className="wb-pill cc-sort-option"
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
            className="wb-pill cc-sort-option"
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
            trackers={sortedFiltered}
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

  list: {
    flex: 1,
    overflowY: 'auto' as const,
    // The last row clears the site's round button in that corner.
    padding: '4px 0 60px',
    scrollbarWidth: 'thin' as const,
    scrollbarColor: 'var(--border) transparent',
  } as CSSProperties,

  icon: {
    fontSize: 'var(--size-control)',
    lineHeight: 1,
    flexShrink: 0,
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
    fontFamily: "var(--font-text)",
    fontSize: '0.75rem',
    color: 'var(--text-secondary)',
    background: 'var(--scrim)',
    padding: '1px 5px',
    borderRadius: 2,
    
  } as CSSProperties,


};
