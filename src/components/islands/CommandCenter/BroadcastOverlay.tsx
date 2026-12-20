import { useState, useEffect, useRef, useCallback } from 'react';
import { t, domainLabel, trackerHref } from '../../../i18n/translations';
import { useLocale } from '../../../i18n/useLocale';
import type { BroadcastPhase } from './useBroadcastMode';
import ImageCarousel from './ImageCarousel';
import { useDragScrub } from './useDragScrub';
import IslandErrorBoundary from '../shared/IslandErrorBoundary';
import { IslandErrorFallback } from '../shared/IslandErrorFallback';
import { useTrackerDetail, prefetchTrackerDetail } from './useTrackerDetail';
import MotionToggle from '../shared/MotionToggle';
import { useMotionPreference } from '../shared/useMotionPreference';
import { sizedThumbnail, SMALL_THUMB_WIDTH } from '../../../lib/media-utils';
import { fallbackLang, localizedHeadline } from '../../../lib/fallback-lang';
import { cardMapUrls, thumbReferrerPolicy } from '../../../lib/map-tile';

interface TrackerForOverlay {
  slug: string;
  shortName: string;
  icon?: string;
  headline?: string;
  /** The served Spanish hero headline, /es/ only (homepage-trackers.ts). */
  headlineEs?: string;
  domain?: string;
  color?: string;
  topKpis: Array<{ value: string; label: string }>;
  latestEventMedia?: { url: string; source: string; tier: number };
  eventImages?: Array<{ url: string; source: string; tier: number }>;
  mapCenter?: { lon: number; lat: number };
  dayCount?: number;
  digestSummary?: string;
  /** 'live' trackers carry the LIVE tag on their card; the tour itself never claims it. */
  temporal?: string;
  status?: string;
}

/** A live, unarchived tracker: the only kind the LIVE tag may name (audit F1). */
export function isLiveTracker(t: { temporal?: string; status?: string }): boolean {
  return t.temporal === 'live' && t.status !== 'archived';
}

interface BreakingTracker {
  slug: string;
  shortName: string;
  headline?: string;
  headlineEs?: string;
  icon: string;
  color: string;
  isBreaking: boolean;
}

interface BroadcastOverlayProps {
  featuredTracker: TrackerForOverlay | null;
  phase: BroadcastPhase;
  progress: number;
  trackerQueue: TrackerForOverlay[];
  currentIndex: number;
  onJumpTo: (slug: string) => void;
  isUserPaused: boolean;
  onUserPause: () => void;
  /** The ▶ button: the only way a paused tour resumes (audit F1). */
  onUserResume: () => void;
  onGoToNext: () => void;
  onGoToPrev: () => void;
  basePath: string;
  breakingTrackers?: BreakingTracker[];
}

const HOVER_GRACE_MS = 500;

export default function BroadcastOverlay(props: BroadcastOverlayProps) {
  return (
    <IslandErrorBoundary
      fallback={<IslandErrorFallback feature="the broadcast overlay" />}
    >
      <BroadcastOverlayInner {...props} />
    </IslandErrorBoundary>
  );
}

function BroadcastOverlayInner({
  featuredTracker,
  phase,
  progress,
  trackerQueue,
  currentIndex,
  onJumpTo,
  isUserPaused,
  onUserPause,
  onUserResume,
  onGoToNext,
  onGoToPrev,
  basePath,
  breakingTrackers = [],
}: BroadcastOverlayProps) {
  const locale = useLocale();
  // Reduced motion / pause button: the broadcast holds one tracker, so the
  // badge must not claim LIVE, and nothing here may move by itself.
  const { still } = useMotionPreference();
  const isPaused = phase === 'paused' || still;
  // 'idle' with a featured tracker is the server-rendered first card: it is
  // shown from the first paint instead of after hydration + the initial
  // delay (F-07), and stays put when the first fly-to lands on it.
  const isVisible = phase === 'dwelling' || phase === 'transitioning' || (phase === 'idle' && featuredTracker !== null);
  const graceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // A pause the pointer caused by resting on the card or the ticker lifts
  // when it leaves; any click, drag or scroll makes the pause the
  // visitor's, and then only ▶ resumes (audit F1).
  const pausedByHoverRef = useRef(false);
  const holdPause = useCallback(() => {
    pausedByHoverRef.current = false;
    if (!isUserPaused) onUserPause();
  }, [isUserPaused, onUserPause]);

  // Keep isUserPaused readable from timers without stale closures, and drop
  // any pending grace timer if broadcast resumes by other means (countdown,
  // Esc) — otherwise the late timer would restart the dwell and skip trackers.
  const isUserPausedRef = useRef(isUserPaused);
  useEffect(() => {
    isUserPausedRef.current = isUserPaused;
    if (!isUserPaused && graceTimerRef.current) {
      clearTimeout(graceTimerRef.current);
      graceTimerRef.current = null;
    }
  }, [isUserPaused]);
  const tickerTrackRef = useRef<HTMLDivElement>(null);
  const activeItemRefs = useRef<Map<number, HTMLSpanElement>>(new Map());

  // Lazy-fetch detail for the currently featured tracker so the
  // paused/expanded lower-third has digestSummary + eventImages without
  // shipping them in the homepage HTML. Pre-warm the next tracker in the
  // queue (kept light: just a Map lookup + idle fetch) so when broadcast
  // auto-advances or the user clicks "next" the panel feels instant.
  const featuredSlug = featuredTracker?.slug ?? null;
  const { detail: featuredDetail, loading: featuredLoading } = useTrackerDetail(featuredSlug);
  useEffect(() => {
    const next = trackerQueue[(currentIndex + 1) % Math.max(1, trackerQueue.length)];
    if (next?.slug) prefetchTrackerDetail(next.slug);
  }, [currentIndex, trackerQueue]);

  const featuredEventImages = featuredDetail?.eventImages ?? featuredTracker?.eventImages ?? [];
  const featuredDigest = featuredDetail?.digestSummary ?? featuredTracker?.digestSummary;
  // The digest summary comes from the English digests (/api/cards/); the
  // headline is the Spanish one on /es/ when served (fallback-lang.ts).
  const featuredHeadline = localizedHeadline(locale, featuredTracker?.headline, featuredTracker?.headlineEs);

  // Compact thumbnail with onError degradation: event media → OSM tile →
  // nothing (same tiering as MobileStoryCarousel). Failed URLs are remembered
  // so the broadcast cycle doesn't retry hotlink-blocked media every dwell.
  const [failedThumbUrls, setFailedThumbUrls] = useState<Set<string>>(new Set());
  const markThumbFailed = useCallback((url: string) => {
    setFailedThumbUrls(prev => (prev.has(url) ? prev : new Set(prev).add(url)));
  }, []);
  const mediaThumbUrl = featuredTracker?.latestEventMedia?.url;
  // Our static map, then the OSM tile only if that file is missing.
  const tileThumbUrl = featuredTracker
    ? cardMapUrls(featuredTracker).find((u) => !failedThumbUrls.has(u))
    : undefined;
  const compactThumbUrl =
    mediaThumbUrl && !failedThumbUrls.has(mediaThumbUrl)
      ? mediaThumbUrl
      : tileThumbUrl && !failedThumbUrls.has(tileThumbUrl)
        ? tileThumbUrl
        : undefined;

  // Ticker: scroll to center the active item whenever currentIndex changes
  // The broadcast cycle drives the ticker position, keeping card + ticker in sync.
  //
  // The scroll this effect starts must not be read as the visitor's: the
  // ticker's onScroll handler pauses the broadcast and jumps to whatever item
  // ends up centred, so every auto-advance used to pause the broadcast by
  // itself ("Resuming in 15s", dim overlay over the globe controls). The
  // effect records its target and the handler ignores scrolls until it is
  // reached. The mount never scrolls: nothing has advanced yet.
  const programmaticScrollRef = useRef<{ target: number; until: number } | null>(null);
  const isFirstTickerScroll = useRef(true);
  useEffect(() => {
    if (isFirstTickerScroll.current) {
      isFirstTickerScroll.current = false;
      return;
    }
    const el = activeItemRefs.current.get(currentIndex);
    if (el && tickerTrackRef.current) {
      const track = tickerTrackRef.current;
      const itemLeft = el.offsetLeft;
      const itemWidth = el.offsetWidth;
      const trackWidth = track.clientWidth;
      const maxScroll = Math.max(0, track.scrollWidth - trackWidth);
      const target = Math.min(maxScroll, Math.max(0, itemLeft - (trackWidth / 2) + (itemWidth / 2)));
      const instant = still;
      if (Math.abs(track.scrollLeft - target) < 1) return;
      programmaticScrollRef.current = { target, until: performance.now() + 4000 };
      track.scrollTo({ left: target, behavior: instant ? 'auto' : 'smooth' });
    }
  // `still` is read, not a trigger: toggling it must not scroll the ticker.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentIndex]);

  // Hover grace period for moving between card and ticker
  const handleMouseEnter = useCallback(() => {
    if (graceTimerRef.current) {
      clearTimeout(graceTimerRef.current);
      graceTimerRef.current = null;
    }
    if (!isUserPaused) {
      pausedByHoverRef.current = true;
      onUserPause();
    }
  }, [isUserPaused, onUserPause]);

  const handleMouseLeave = useCallback(() => {
    if (!isUserPaused || !pausedByHoverRef.current) return;
    graceTimerRef.current = setTimeout(() => {
      graceTimerRef.current = null;
      // Read via ref — the closure's isUserPaused may be stale by now.
      if (isUserPausedRef.current && pausedByHoverRef.current) {
        pausedByHoverRef.current = false;
        onUserResume();
      }
    }, HOVER_GRACE_MS);
  }, [isUserPaused, onUserResume]);

  // Cleanup grace timer
  useEffect(() => {
    return () => {
      if (graceTimerRef.current) clearTimeout(graceTimerRef.current);
    };
  }, []);

  // Ticker: detect which item is centered after user scrolls, update card to match
  const scrollTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const userScrollingRef = useRef(false);

  const handleTickerScroll = useCallback(() => {
    // Our own centring scroll (see above): ignore it until it lands, or
    // until a generous deadline in case the browser stops short of it.
    const own = programmaticScrollRef.current;
    if (own) {
      const track = tickerTrackRef.current;
      if (performance.now() < own.until && track && Math.abs(track.scrollLeft - own.target) >= 2) return;
      programmaticScrollRef.current = null;
      return;
    }
    // Mark as user-initiated scroll
    if (!userScrollingRef.current) {
      userScrollingRef.current = true;
      holdPause();
    }
    // Debounce: detect centered item after scroll stops
    if (scrollTimeoutRef.current) clearTimeout(scrollTimeoutRef.current);
    scrollTimeoutRef.current = setTimeout(() => {
      userScrollingRef.current = false;
      const track = tickerTrackRef.current;
      if (!track) return;
      const trackCenter = track.scrollLeft + track.clientWidth / 2;
      let closestIdx = 0;
      let closestDist = Infinity;
      activeItemRefs.current.forEach((el, idx) => {
        const itemCenter = el.offsetLeft + el.offsetWidth / 2;
        const dist = Math.abs(itemCenter - trackCenter);
        if (dist < closestDist) {
          closestDist = dist;
          closestIdx = idx;
        }
      });
      if (closestIdx !== currentIndex) onJumpTo(trackerQueue[closestIdx]?.slug);
    }, 200);
  }, [holdPause, currentIndex, onJumpTo, trackerQueue]);

  // Cleanup scroll timeout
  useEffect(() => {
    return () => { if (scrollTimeoutRef.current) clearTimeout(scrollTimeoutRef.current); };
  }, []);

  // Mouse drag-to-scroll with inertia
  const dragStartXRef = useRef<number | null>(null);
  const dragScrollStartRef = useRef(0);
  const dragLastXRef = useRef(0);
  const dragVelocityRef = useRef(0);
  const inertiaRafRef = useRef<number>(0);
  const inertiaCancelledRef = useRef(false);
  const [isDragging, setIsDragging] = useState(false);

  const handleMouseDown = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    cancelAnimationFrame(inertiaRafRef.current);
    inertiaCancelledRef.current = false;
    dragStartXRef.current = e.clientX;
    dragLastXRef.current = e.clientX;
    dragVelocityRef.current = 0;
    dragScrollStartRef.current = tickerTrackRef.current?.scrollLeft ?? 0;
    setIsDragging(true);
  }, []);

  useEffect(() => {
    if (!isDragging) return;
    const onMouseMove = (e: MouseEvent) => {
      if (dragStartXRef.current === null || !tickerTrackRef.current) return;
      const dx = dragStartXRef.current - e.clientX;
      tickerTrackRef.current.scrollLeft = dragScrollStartRef.current + dx;
      // Track velocity for inertia
      dragVelocityRef.current = dragLastXRef.current - e.clientX;
      dragLastXRef.current = e.clientX;
    };
    const onMouseUp = () => {
      dragStartXRef.current = null;
      setIsDragging(false);
      // Apply inertia
      let velocity = dragVelocityRef.current;
      const friction = 0.95;
      const tick = () => {
        // Cancelled flag stops re-scheduling after unmount cleanup — a frame
        // already in flight when cancelAnimationFrame runs would otherwise
        // keep mutating the unmounted ticker DOM.
        if (inertiaCancelledRef.current) return;
        if (Math.abs(velocity) < 0.5 || !tickerTrackRef.current) return;
        tickerTrackRef.current.scrollLeft += velocity;
        velocity *= friction;
        inertiaRafRef.current = requestAnimationFrame(tick);
      };
      inertiaRafRef.current = requestAnimationFrame(tick);
    };
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
    return () => {
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
    };
  }, [isDragging]);

  // Cleanup inertia on unmount
  useEffect(() => {
    return () => {
      inertiaCancelledRef.current = true;
      cancelAnimationFrame(inertiaRafRef.current);
    };
  }, []);

  // Card drag (swipe left/right on the lower-third)
  const cardDrag = useDragScrub({
    onPrev: () => { onGoToPrev(); holdPause(); },
    onNext: () => { onGoToNext(); holdPause(); },
    onDragStart: holdPause,
  });

  // Double-click card → navigate
  const handleCardDoubleClick = useCallback(() => {
    if (featuredTracker) {
      window.location.href = trackerHref(basePath, featuredTracker.slug, locale);
    }
  }, [featuredTracker, basePath, locale]);

  // Click ticker item → jump + pause
  const handleTickerItemClick = useCallback((slug: string) => {
    onJumpTo(slug);
    holdPause();
  }, [onJumpTo, holdPause]);

  return (
    <>
      {/* Dim overlay when user-paused */}
      {isUserPaused && (
        <div className="broadcast-dim-overlay" />
      )}

      {/* LIVE / PAUSED Badge + the visible pause control (WCAG 2.2.2) */}
      <div className="broadcast-status-row">
        <div className={`broadcast-live-badge ${isPaused ? 'paused' : ''}`}>
          <div className="broadcast-live-dot" />
          <span className="broadcast-live-text">
            {/* "Tour", not "LIVE": the tour cycles archived and historical
                trackers too (audit F1). Live trackers say so on their card. */}
            {isPaused ? t('broadcast.paused', locale) : t('broadcast.tour', locale)}
          </span>
        </div>
        <MotionToggle className="broadcast-motion-toggle" />
      </div>

      {/* Paused by the visitor: only this resumes the tour. */}
      {isUserPaused && (
        <button type="button" className="broadcast-resume-btn" onClick={() => { pausedByHoverRef.current = false; onUserResume(); }}>
          ▶ {t('broadcast.resumeTour', locale)}
        </button>
      )}

      {/* Lower-Third — compact or expanded */}
      {featuredTracker && (
        <div
          className={`broadcast-lower-third ${isVisible || isUserPaused ? 'visible' : ''} ${isUserPaused ? 'expanded' : ''}`}
          onMouseEnter={handleMouseEnter}
          onMouseLeave={handleMouseLeave}
          onClick={holdPause}
          onDoubleClick={handleCardDoubleClick}
          {...cardDrag.handlers}
        >
          <div
            className="broadcast-lt-accent"
            style={{ background: featuredTracker.color || 'var(--accent-blue)' }}
          />
          <div className="broadcast-lt-body">
            {isUserPaused ? (
              /* ── Expanded layout ── */
              <div className="broadcast-lt-expanded">
                <div className="broadcast-lt-expanded-text">
                  <div className="broadcast-lt-category">
                    {domainLabel(featuredTracker.domain, locale)}
                    {featuredTracker.dayCount != null && ` · ${t('broadcast.day', locale)} ${featuredTracker.dayCount}`}
                  </div>
                  <div className="broadcast-lt-name">
                    {featuredTracker.icon} {featuredTracker.shortName}
                    {isLiveTracker(featuredTracker) && <span className="broadcast-lt-live">{t('broadcast.live', locale)}</span>}
                  </div>
                  {featuredHeadline.text && (
                    <div className="broadcast-lt-headline" lang={featuredHeadline.lang}>{featuredHeadline.text}</div>
                  )}
                  {featuredDigest ? (
                    <div className="broadcast-lt-digest" lang={fallbackLang(locale, true)}>{featuredDigest}</div>
                  ) : featuredLoading ? (
                    /* Skeleton — keeps lower-third height stable while detail
                       resolves, so the LIVE pulse doesn't reflow. */
                    <div className="broadcast-lt-digest broadcast-lt-digest-skeleton" aria-hidden />
                  ) : null}
                  {featuredTracker.topKpis.length > 0 && (
                    <div className="broadcast-lt-kpis-row">
                      {featuredTracker.topKpis.slice(0, 3).map((kpi, i) => (
                        <div key={i} className="broadcast-lt-kpi-item">
                          <span className={`broadcast-lt-kpi-value kpi-color-${i}`}>{kpi.value}</span>
                          <span className="broadcast-lt-kpi-label">{kpi.label}</span>
                          {i < Math.min(featuredTracker.topKpis.length, 3) - 1 && (
                            <div className="broadcast-lt-kpi-divider" />
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                  <a
                    className="broadcast-lt-open-link"
                    href={trackerHref(basePath, featuredTracker.slug, locale)}
                    onClick={(e) => e.stopPropagation()}
                  >
                    {t('broadcast.openDashboard', locale)}
                  </a>
                </div>
                <div className="broadcast-lt-expanded-image">
                  <ImageCarousel
                    images={featuredEventImages}
                    autoAdvance={true}
                    fallbackIcon={featuredTracker.icon}
                    fallbackDomain={featuredTracker.domain}
                  />
                </div>
              </div>
            ) : (
              /* ── Compact layout with optional thumbnail ── */
              <div className="broadcast-lt-compact">
                {compactThumbUrl && (
                  <img
                    key={compactThumbUrl}
                    className="broadcast-lt-compact-thumb"
                    src={sizedThumbnail(compactThumbUrl, SMALL_THUMB_WIDTH)}
                    alt=""
                    width={64}
                    height={64}
                    loading="lazy"
                    decoding="async"
                    referrerPolicy={thumbReferrerPolicy(compactThumbUrl)}
                    onError={() => markThumbFailed(compactThumbUrl)}
                  />
                )}
                <div className="broadcast-lt-compact-text">
                  {featuredTracker.domain && (
                    <div className="broadcast-lt-category">{domainLabel(featuredTracker.domain, locale)}</div>
                  )}
                  <div className="broadcast-lt-name">
                    {featuredTracker.icon} {featuredTracker.shortName}
                    {isLiveTracker(featuredTracker) && <span className="broadcast-lt-live">{t('broadcast.live', locale)}</span>}
                  </div>
                  {featuredHeadline.text && (
                    <div className="broadcast-lt-headline" lang={featuredHeadline.lang}>{featuredHeadline.text}</div>
                  )}
                  {featuredTracker.topKpis?.[0] && (
                    <div className="broadcast-lt-kpi">
                      <span className="broadcast-lt-kpi-value">{featuredTracker.topKpis[0].value}</span>
                      <span className="broadcast-lt-kpi-label">{featuredTracker.topKpis[0].label}</span>
                    </div>
                  )}
                  <div className="broadcast-lt-progress" hidden={still}>
                    <div
                      className="broadcast-lt-progress-fill"
                      style={{ width: `${progress * 100}%` }}
                    />
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* News Ticker */}
      {trackerQueue.length > 0 && (
        <div
          id="tour-ticker"
          className="broadcast-ticker"
          onMouseEnter={handleMouseEnter}
          onMouseLeave={handleMouseLeave}
        >
          {/* The label names the ticker; each breaking item carries its own
              tag. A "BREAKING" label sat right next to the first item's
              "BREAKING" tag and read as "BREAKING BREAKING" (F-10). */}
          <div className="broadcast-ticker-label">WATCHBOARD</div>
          <div
            className="broadcast-ticker-track"
            ref={tickerTrackRef}
            onScroll={handleTickerScroll}
            onMouseDown={handleMouseDown}
            style={{ cursor: isDragging ? 'grabbing' : 'grab' }}
          >
            {breakingTrackers.map((bt) => (
              <span
                key={`breaking-${bt.slug}`}
                className={`broadcast-ticker-item${bt.isBreaking ? ' breaking' : ''}`}
                onClick={(e) => { e.stopPropagation(); window.location.href = trackerHref(basePath, bt.slug, locale); }}
              >
                {/* Only trackers flagged breaking get the tag: the list also
                    holds trending ones (recent events, not breaking). */}
                {bt.isBreaking && <span className="broadcast-ticker-breaking-tag">{t('cc.breaking', locale)}</span>}
                {bt.icon} {bt.shortName} — {(() => {
                  const h = localizedHeadline(locale, bt.headline, bt.headlineEs);
                  if (h.text) return h.lang ? <span lang={h.lang}>{h.text}</span> : h.text;
                  return t(bt.isBreaking ? 'cc.breakingNews' : 'broadcast.tracking', locale);
                })()}
                <span className="broadcast-ticker-separator">|</span>
              </span>
            ))}
            {trackerQueue.map((tr, i) => (
              <span
                key={tr.slug}
                ref={(el) => { if (el) activeItemRefs.current.set(i, el); }}
                className={`broadcast-ticker-item ${i === currentIndex ? 'active' : ''}`}
                onClick={(e) => { e.stopPropagation(); handleTickerItemClick(tr.slug); }}
              >
                {tr.icon} {tr.shortName} — {(() => {
                  const h = localizedHeadline(locale, tr.headline, tr.headlineEs);
                  if (h.text) return h.lang ? <span lang={h.lang}>{h.text}</span> : h.text;
                  return t('broadcast.tracking', locale);
                })()}
                {i < trackerQueue.length - 1 && <span className="broadcast-ticker-separator">|</span>}
              </span>
            ))}
          </div>
        </div>
      )}
    </>
  );
}
