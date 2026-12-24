import { useState, useMemo, useCallback, useRef, useEffect, memo, Fragment } from 'react';
import { type TrackerCardData, filterTrackers } from '../../../lib/tracker-directory-utils';
import { domainLabel, t, trackerHref, type Locale } from '../../../i18n/translations';
import ViewModeToggle, { type ViewMode } from './ViewModeToggle';
import GeoAccordion from './GeoAccordion';
import FeedRow from './FeedRow';
import TopicCard from './TopicCard';
import { sortByRelevance, sortByActivity } from '../../../lib/relevance';
import { loadTopicNames, type TopicNames } from '../../../lib/topic-names';
import { bucketFeed, feedSegments, feedOrder, feedLayout } from '../../../lib/feed-buckets';
import type { Area } from '../../../lib/areas';
import AreaChips from '../shared/AreaChips';

interface Props {
  trackers: TrackerCardData[];
  basePath: string;
  /** The chosen topic; its card opens in its place in the list. None on a phone, where the card is under the globe. */
  activeTracker: string | null;
  followedSlugs: string[];
  areas: Area[];
  onToggleArea: (area: Area) => void;
  compareSlugs: string[];
  onSelectTracker: (slug: string | null) => void;
  onHoverTracker: (slug: string | null) => void;
  onToggleFollow: (slug: string) => void;
  onToggleCompare: (slug: string) => void;
  locale: Locale;
  searchRef?: React.RefObject<HTMLInputElement | null>;
  viewMode: ViewMode;
  onChangeViewMode: (mode: ViewMode) => void;
  geoExpandedKeys: Set<string>;
  onGeoExpandedKeysChange: (keys: Set<string>) => void;
  onHoverGeoNode?: (nodeId: string, level: string) => void;
  onLeaveGeoNode?: () => void;
  onClickGeoNode?: (nodeId: string, level: string) => void;
  activeGeoPath?: string[] | null;
  /** The topic the tour is on: its row is marked and the list stays where the reader left it. */
  featuredSlug?: string | null;
}

// ── FeedList ──

interface FeedListProps {
  trackers: TrackerCardData[];
  followedSlugs: string[];
  featuredSlug: string | null;
  locale: Locale;
  viewMode: ViewMode;
  isSearching: boolean;
  /** Render the list in the given order with no recency buckets (activity sort). */
  flat: boolean;
  compareSlugs: string[];
  basePath: string;
  activeTracker: string | null;
  onSelectTracker: (slug: string | null) => void;
  onHoverTracker: (slug: string | null) => void;
  onToggleFollow: (slug: string) => void;
  renderCard: (tracker: TrackerCardData) => React.ReactNode;
  onToggleCompare: (slug: string) => void;
}

const FeedList = memo(function FeedList({
  trackers, followedSlugs, featuredSlug, locale, viewMode, isSearching, flat, compareSlugs, basePath, activeTracker,
  onSelectTracker, onHoverTracker, onToggleFollow, onToggleCompare, renderCard,
}: FeedListProps) {
  const followed = useMemo(() => new Set(followedSlugs), [followedSlugs]);
  const compared = useMemo(() => new Set(compareSlugs), [compareSlugs]);

  const renderOne = (tracker: TrackerCardData, isDimmed: boolean) => activeTracker === tracker.slug ? renderCard(tracker) : (
    <FeedRow
      key={tracker.slug}
      tracker={tracker}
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

  if (trackers.length === 0) return <div className="cc-feed-none">{t('cc.searchNone', locale)}</div>;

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

  // Followed → recent → older (dimmed): the order the arrow keys walk too (feed-buckets.ts).
  return (
    <>
      {feedSegments(bucketFeed(trackers, { followedSlugs, now: Date.now() })).map((seg, i) => (
        seg.kind === 'divider'
          ? <div key={`divider-${i}`} className="cc-feed-divider" />
          : <Fragment key={seg.bucket}>{seg.rows.map((tr) => renderOne(tr, seg.bucket === 'older'))}</Fragment>
      ))}
    </>
  );
});

// ── The panel ──

/**
 * The list of topics beside the globe, or in its own tab on a phone. It all
 * scrolls together, with the search always at the top, and it never moves by
 * itself: only a new search (back to the start) and the reader's own choice do.
 */
export default function SidebarPanel(props: Props) {
  const {
    trackers, basePath, activeTracker, followedSlugs, areas, onToggleArea, compareSlugs, onSelectTracker, onHoverTracker,
    onToggleFollow, onToggleCompare, locale, searchRef, viewMode, onChangeViewMode, featuredSlug,
  } = props;
  const scrollRef = useRef<HTMLDivElement>(null);
  const [searchQuery, setSearchQuery] = useState('');
  // Every name the topics go by, asked for when the reader comes to the box.
  const [names, setNames] = useState<ReadonlyMap<string, TopicNames>>();
  const askNames = useCallback(() => {
    void loadTopicNames(basePath).then((list) => setNames(new Map(list.map((n) => [n.slug, n]))));
  }, [basePath]);
  // Relevance (breaking/followed/activity/recency) or the raw activity index (E7). Remembered per browser.
  const [sortMode, setSortMode] = useState<'relevance' | 'activity'>('relevance');
  const [showAreas, setShowAreas] = useState(false);
  // Read the saved choice after mount so server and first client render agree.
  useEffect(() => {
    try { if (localStorage.getItem('watchboard:sidebar-sort') === 'activity') setSortMode('activity'); } catch { /* private mode */ }
  }, []);
  const toTop = () => { if (scrollRef.current) scrollRef.current.scrollTop = 0; };
  const changeSort = useCallback((m: 'relevance' | 'activity') => {
    setSortMode(m);
    toTop();
    try { localStorage.setItem('watchboard:sidebar-sort', m); } catch { /* private mode */ }
  }, []);

  // In the order chosen, or the best match first while searching.
  const shown = useMemo(
    () => filterTrackers(sortMode === 'activity' ? sortByActivity(trackers) : sortByRelevance(trackers, followedSlugs), null, searchQuery, names),
    [trackers, searchQuery, names, followedSlugs, sortMode],
  );
  const isSearching = searchQuery.trim().length > 0;
  // What was searched for is at the top, wherever the list was.
  useEffect(toTop, [searchQuery]);
  // A topic chosen on the globe that the search leaves out: its card comes first.
  useEffect(() => {
    if (activeTracker && !shown.some((x) => x.slug === activeTracker)) setSearchQuery('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTracker]);

  // Arrow-key order = the visible order. The geographic view returns early in handleKeyDown.
  const flatSlugs = useMemo(
    () => feedOrder(shown, { followedSlugs, now: Date.now(), layout: isSearching ? 'flat' : feedLayout(viewMode, sortMode) }).map((x) => x.slug),
    [shown, followedSlugs, viewMode, sortMode, isSearching],
  );

  const handleKeyDown = useCallback((e: React.KeyboardEvent) => {
    const target = e.target as HTMLElement;
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && viewMode !== 'geographic') {
      e.preventDefault();
      const step = e.key === 'ArrowDown' ? 1 : -1;
      const at = activeTracker ? flatSlugs.indexOf(activeTracker) : -1;
      onSelectTracker(flatSlugs[at < 0 ? (step > 0 ? 0 : flatSlugs.length - 1) : (at + step + flatSlugs.length) % flatSlugs.length] ?? null);
    }
    // Enter opens the chosen topic, unless the focus is on a link or button, which has its own.
    if (e.key === 'Enter' && activeTracker && !target.closest('a, button, [role="button"]')) {
      window.location.href = trackerHref(basePath, activeTracker, locale);
    }
  }, [activeTracker, flatSlugs, onSelectTracker, basePath, viewMode, locale]);

  const renderCard = (tracker: TrackerCardData) => (
    <TopicCard
      key={tracker.slug}
      tracker={tracker}
      basePath={basePath}
      isFollowed={followedSlugs.includes(tracker.slug)}
      isCompared={compareSlugs.includes(tracker.slug)}
      onSelect={onSelectTracker}
      onToggleFollow={onToggleFollow}
      onToggleCompare={onToggleCompare}
      locale={locale}
    />
  );

  return (
    <div ref={scrollRef} className="cc-sidebar-inner" onKeyDown={handleKeyDown} tabIndex={-1}>
      <h2 className="sr-only">{t('cc.directoryLabel', locale)}</h2>
      <div className="cc-search">
        <input
          ref={searchRef}
          type="text"
          className="cc-search-input"
          placeholder={t('sidebar.searchTrackers', locale)}
          value={searchQuery}
          onFocus={askNames}
          onChange={(e) => setSearchQuery(e.target.value)}
          aria-label={t('sidebar.searchTrackers', locale)}
        />
      </div>

      <div className="cc-feed-tabrow">
        <ViewModeToggle mode={viewMode} onChange={(m) => { onChangeViewMode(m); toTop(); }} />
        {compareSlugs.length > 0 && (
          <span className="cc-compare-count" role="status">{t('compare.comparing', locale)} {compareSlugs.length}</span>
        )}
      </div>

      <div className="cc-sort-toggle">
        <div className="cc-sort-group" role="radiogroup" aria-label={t('sidebar.sortBy', locale)} data-testid="sidebar-sort">
          <span className="cc-sort-label">{t('sidebar.sortBy', locale)}</span>
          {(['relevance', 'activity'] as const).map((m) => (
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
        <button
          type="button"
          className="wb-pill cc-sort-option"
          aria-expanded={showAreas}
          aria-controls="cc-areas"
          onClick={() => { setShowAreas((v) => !v); toTop(); }}
          data-testid="areas-toggle"
        >
          <span aria-hidden="true">☆</span> {t('areas.button', locale)}
        </button>
      </div>
      <div id="cc-areas" hidden={!showAreas}>
        {showAreas && <AreaChips areas={areas} follows={followedSlugs} locale={locale} onToggle={onToggleArea} />}
      </div>

      <div className="cc-feed" data-testid="sidebar-feed">
        {viewMode === 'geographic' ? (
          <GeoAccordion
            trackers={shown}
            basePath={basePath}
            activeTracker={activeTracker}
            renderCard={renderCard}
            onSelectTracker={onSelectTracker}
            onHoverTracker={onHoverTracker}
            expandedKeys={props.geoExpandedKeys}
            onExpandedKeysChange={props.onGeoExpandedKeysChange}
            onHoverGeoNode={props.onHoverGeoNode}
            onLeaveGeoNode={props.onLeaveGeoNode}
            onClickGeoNode={props.onClickGeoNode}
            activeGeoPath={props.activeGeoPath}
          />
        ) : (
          <FeedList
            trackers={shown}
            followedSlugs={followedSlugs}
            activeTracker={activeTracker}
            compareSlugs={compareSlugs}
            featuredSlug={featuredSlug ?? null}
            basePath={basePath}
            locale={locale}
            viewMode={viewMode}
            flat={sortMode === 'activity'}
            onSelectTracker={onSelectTracker}
            onHoverTracker={onHoverTracker}
            onToggleFollow={onToggleFollow}
            onToggleCompare={onToggleCompare}
            renderCard={renderCard}
            isSearching={isSearching}
          />
        )}
      </div>
    </div>
  );
}
