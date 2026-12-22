import { useRef, useCallback, useEffect, useMemo, useState } from 'react';
import type { TrackerCardData } from '../../../lib/tracker-directory-utils';
import { haptic } from '../../../lib/haptic';
import { relativeTime } from '../../../lib/event-utils';
import { t, tf, trackerHref, type Locale } from '../../../i18n/translations';
import { useLocale } from '../../../i18n/useLocale';
import ImageCarousel from './ImageCarousel';
import { useStoryState } from './useStoryState';
import { resetTour } from '../../../lib/onboarding';
import MobileOnboarding, { MOBILE_TOUR_REPLAY_EVENT } from '../Onboarding/MobileOnboarding';
import { useTrackerDetail, prefetchTrackerDetail, getCachedDetail } from './useTrackerDetail';
import type { Interests } from '../../../lib/interests';
import MotionToggle from '../shared/MotionToggle';
import { useMotionPreference } from '../shared/useMotionPreference';
import { isNewTabClick } from '../../../lib/link-click';
import { fallbackLang, localizedHeadline } from '../../../lib/fallback-lang';
import { cardMapUrls, isOsmTile, thumbReferrerPolicy } from '../../../lib/map-tile';
import { scrollWithin } from '../../../lib/scroll-within';

// ── Types ──

interface Props {
  trackers: TrackerCardData[];
  basePath: string;
  followedSlugs?: string[];
  interests?: Interests;
  onTrackerChange?: (slug: string) => void;
  /** When false, suppresses rAF auto-advance + localStorage writes. Used so
   *  the SSR-rendered carousel doesn't waste CPU on desktop or hidden tabs. */
  enabled?: boolean;
  /** False while the carousel is scrolled out of view: the story waits. */
  onScreen?: boolean;
  /** Page locale when the parent knows it at build time (CommandCenter's
   *  initialLocale): the circles' links are in the server HTML, and the hook
   *  alone renders English there, so /es/ linked to the English dashboards. */
  locale?: Locale;
}

// ── Constants ──

const SWIPE_THRESHOLD_PX = 50;

const KPI_COLORS = [
  'var(--accent-red)',
  'var(--accent-amber)',
  'var(--accent-blue)',
] as const;

const DOMAIN_GRADIENTS: Record<string, string> = {
  military: 'linear-gradient(135deg, #1a0a0a, #2c1010, #0d1117)',
  conflict: 'linear-gradient(135deg, #1a0a0a, #2c1010, #0d1117)',
  politics: 'linear-gradient(135deg, #0a0a1a, #101030, #0d1117)',
  sports: 'linear-gradient(135deg, #0a1a0a, #102010, #0d1117)',
  crisis: 'linear-gradient(135deg, #1a0f00, #2c1a05, #0d1117)',
  culture: 'linear-gradient(135deg, #1a0a1a, #2c102c, #0d1117)',
  default: 'linear-gradient(135deg, #12141a, #181b23, #0d1117)',
};

const LIVE_THRESHOLD_MS = 6 * 3600_000;

// ── Helpers ──

function isLive(dateStr: string): boolean {
  return Date.now() - new Date(dateStr).getTime() < LIVE_THRESHOLD_MS;
}

function domainGradient(domain?: string): string {
  if (!domain) return DOMAIN_GRADIENTS.default;
  return DOMAIN_GRADIENTS[domain] ?? DOMAIN_GRADIENTS.default;
}

// ── Component ──

export default function MobileStoryCarousel({ trackers, basePath, followedSlugs = [], interests, onTrackerChange, enabled = true, onScreen = true, locale: localeProp }: Props) {
  const hookLocale = useLocale();
  const locale = localeProp ?? hookLocale;
  // Reduced motion / pause button: stories wait for the reader. An infinite
  // interval keeps the timer at 0 % without touching useStoryState; taps and
  // swipes still move between stories. Out of view, they wait too.
  const { still } = useMotionPreference();

  // Slide count source for the active story — useStoryState reads this in
  // goNext/goPrev so multi-image stories cycle through all frames once
  // /api/cards/{slug}.json resolves rather than auto-advancing after one tick.
  const story = useStoryState({
    trackers,
    followedSlugs,
    interests,
    onTrackerChange,
    enabled,
    autoAdvanceMs: still || !onScreen ? Number.POSITIVE_INFINITY : undefined,
    getSlideCount: (slug) => getCachedDetail(slug)?.eventImages?.length,
  });

  const touchStartY = useRef<number | null>(null);
  const touchStartX = useRef<number | null>(null);
  const circlesRef = useRef<HTMLDivElement>(null);
  const lastTapTime = useRef<number>(0);

  // Auto-scroll circle row to keep active circle visible
  useEffect(() => {
    const container = circlesRef.current;
    if (!container) return;
    const activeCircle = container.children[story.currentIndex] as HTMLElement | undefined;
    if (activeCircle) {
      scrollWithin(activeCircle, { behavior: still ? 'auto' : 'smooth', centerX: true });
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [story.currentIndex]);

  const handleCardTap = useCallback(() => {
    const now = Date.now();
    const DOUBLE_TAP_MS = 300;

    if (now - lastTapTime.current < DOUBLE_TAP_MS) {
      // Double tap → open tracker
      haptic();
      const slug = story.eligible[story.currentIndex]?.slug;
      if (slug) window.location.href = trackerHref(basePath, slug, locale);
      return;
    }
    lastTapTime.current = now;

    // Single tap → pause/resume
    if (story.paused) {
      story.handleResume();
    } else {
      story.handlePause();
    }
  }, [story.paused, story.handlePause, story.handleResume, basePath, story.eligible, story.currentIndex, locale]);

  // Swipe detection: horizontal + vertical
  const handleTouchStart = useCallback((e: React.TouchEvent) => {
    touchStartY.current = e.touches[0].clientY;
    touchStartX.current = e.touches[0].clientX;
  }, []);

  const handleTouchEnd = useCallback(
    (e: React.TouchEvent) => {
      if (touchStartY.current === null || touchStartX.current === null) return;
      const deltaY = touchStartY.current - e.changedTouches[0].clientY;
      const deltaX = touchStartX.current - e.changedTouches[0].clientX;
      touchStartY.current = null;
      touchStartX.current = null;

      // Horizontal swipe skips entire tracker (not individual slides)
      if (Math.abs(deltaX) > Math.abs(deltaY) && Math.abs(deltaX) > SWIPE_THRESHOLD_PX) {
        if (deltaX > 0) { story.skipToNextTracker(); haptic(); } // swipe left = next tracker
        else { story.skipToPrevTracker(); haptic(); }             // swipe right = prev tracker
        return;
      }
    },
    [story.skipToNextTracker, story.skipToPrevTracker],
  );

  // Hooks must run in stable order — fetch detail + prefetch BEFORE the
  // empty-eligible early return below. baseTracker may be undefined when
  // eligible is empty, in which case useTrackerDetail receives null and
  // skips the fetch.
  const baseTracker: TrackerCardData | undefined = story.eligible[story.currentIndex];

  // Lazy-fetch detail (digestSummary, digestSectionsUpdated, full
  // eventImages) for the visible story + 1 prefetch ahead so swipe-next is
  // instant. Detail is merged onto the shell so downstream code can keep
  // reading `tracker.eventImages` etc as before — when detail is still
  // loading those fields stay undefined and the existing fallbacks kick in.
  const { detail } = useTrackerDetail(baseTracker?.slug ?? null);
  useEffect(() => {
    if (story.eligible.length === 0) return;
    const next = story.eligible[(story.currentIndex + 1) % story.eligible.length];
    if (next?.slug) prefetchTrackerDetail(next.slug);
  }, [story.currentIndex, story.eligible]);

  const tracker = useMemo<TrackerCardData | undefined>(() => {
    if (!baseTracker) return undefined;
    if (!detail) return baseTracker;
    return {
      ...baseTracker,
      digestSummary: detail.digestSummary ?? baseTracker.digestSummary,
      digestSectionsUpdated: detail.digestSectionsUpdated ?? baseTracker.digestSectionsUpdated,
      eventImages: detail.eventImages ?? baseTracker.eventImages,
    };
  }, [baseTracker, detail]);

  if (!tracker || story.eligible.length === 0) return null;

  return (
    <div className="story-carousel">
      {/* Hidden on desktop (CSS), where `enabled` is false: mounting the
          mobile tour there put a second aria-modal dialog behind the desktop
          one and stole the first Tab (A11Y-01 / F-05). */}
      {enabled && <MobileOnboarding />}
      <MotionToggle
        className="story-motion-toggle"
        style={{
          position: 'absolute',
          top: 6,
          right: 42,
          zIndex: 10,
          background: 'rgba(0,0,0,0.4)',
          border: '1px solid rgba(255,255,255,0.15)',
          borderRadius: '50%',
          width: 28,
          height: 28,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          color: 'rgba(255,255,255,0.7)',
          cursor: 'pointer',
          fontSize: '0.75rem',
        }}
      />
      <button
        type="button"
        aria-label={t('tour.replay', locale)}
        title={t('tour.replay', locale)}
        onClick={() => {
          resetTour('mobile');
          window.dispatchEvent(new CustomEvent(MOBILE_TOUR_REPLAY_EVENT));
        }}
        style={{
          position: 'absolute',
          top: 6,
          right: 8,
          zIndex: 10,
          background: 'rgba(0,0,0,0.4)',
          border: '1px solid rgba(255,255,255,0.15)',
          borderRadius: '50%',
          width: 28,
          height: 28,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          color: 'rgba(255,255,255,0.7)',
          cursor: 'pointer',
          fontSize: '0.85rem',
        }}
      >↻</button>
      {/* Circle row. Each circle is a real link to its dashboard (audit
          2026-12-19: the homepage HTML linked to no tracker): a tap shows
          the story, a new-tab click or a crawler follows the link. */}
      <div className="story-circles" ref={circlesRef}>
        {story.eligible.map((t, i) => (
          <a
            key={t.slug}
            className="story-circle"
            href={trackerHref(basePath, t.slug, locale)}
            aria-current={i === story.currentIndex ? 'true' : undefined}
            onClick={(e) => {
              if (isNewTabClick(e)) return;
              e.preventDefault();
              story.goTo(i);
              if (story.paused) story.handleResume();
            }}
          >
            <span
              className={`story-circle-ring${i === story.currentIndex ? ' active' : ''}${story.seenSlugs.has(t.slug) && i !== story.currentIndex ? ' seen' : ''}`}
            >
              <span className="story-circle-inner" aria-hidden="true">{t.icon ?? '?'}</span>
            </span>
            <span className="story-circle-label">{t.shortName}</span>
          </a>
        ))}
      </div>

      {/* Story card */}
      <div
        key={tracker.slug}
        className={`story-card story-card-enter ${story.paused ? 'story-card-paused' : ''}`}
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
        onClick={handleCardTap}
      >
        {/* Progress bars — one segment per slide in current tracker */}
        <div className="story-progress">
          {Array.from({ length: Math.max(1, tracker.eventImages?.length ?? 1) }, (_, i) => (
            <div key={i} className="story-progress-segment">
              <div
                ref={i === story.slideIndex ? story.progressBarRef : undefined}
                className={`story-progress-fill${i < story.slideIndex ? ' complete' : ''}${i > story.slideIndex ? ' upcoming' : ''}`}
                style={i === story.slideIndex ? { width: '0%' } : undefined}
              />
            </div>
          ))}
        </div>

        {/* Paused indicator */}
        {story.paused && (
          <div className="story-paused-badge">
            {t('story.paused', locale)} · {t('story.resumingIn', locale)} {story.pauseCountdown}s
          </div>
        )}

        {/* Header */}
        <div className="story-header">
          <div className="story-avatar">{tracker.icon ?? '?'}</div>
          <div className="story-meta">
            <div className="story-name">{tracker.shortName}</div>
            <div className="story-date" suppressHydrationWarning>
              {t('story.day', locale)} {tracker.dayCount} &middot; {relativeTime(tracker.lastUpdated, locale)}
            </div>
          </div>
          {isLive(tracker.lastUpdated) ? (
            <span className="story-live-badge" suppressHydrationWarning>{story.paused ? t('story.paused', locale) : t('story.live', locale)}</span>
          ) : (
            <span className="story-date" suppressHydrationWarning>{relativeTime(tracker.lastUpdated, locale)}</span>
          )}
        </div>

        {/* Image area — carousel when paused, slide-indexed image otherwise */}
        <div className="story-image">
          {story.paused && tracker.eventImages && tracker.eventImages.length > 1 ? (
            <div className="story-image-carousel-wrap">
              <ImageCarousel
                images={tracker.eventImages}
                autoAdvance={true}
                fallbackIcon={tracker.icon}
                fallbackDomain={tracker.domain}
              />
            </div>
          ) : (
            <StoryImage tracker={tracker} slideIndex={story.slideIndex} locale={locale} />
          )}
          {(tracker.eventImages?.length ?? 0) > 1 && !story.paused && (
            <div className="story-slide-counter">{story.slideIndex + 1}/{tracker.eventImages!.length}</div>
          )}
        </div>

        {/* Content — expanded when paused; per-slide text for slides 1+ */}
        {(() => {
          const currentSlideImage = tracker.eventImages?.[story.slideIndex];
          // Slides 1+ show an event's English title; slide 0 the hero headline,
          // Spanish on /es/ when served. English is marked (fallback-lang.ts).
          const eventSlide = story.slideIndex > 0 && !!currentSlideImage?.eventTitle;
          const hero = localizedHeadline(locale, tracker.headline, tracker.headlineEs);
          const displayHeadline = eventSlide ? currentSlideImage!.eventTitle : hero.text;
          const headlineLang = eventSlide ? fallbackLang(locale, true) : hero.lang;
          const displayBriefing = (story.slideIndex > 0 && currentSlideImage?.eventDetail) ? currentSlideImage.eventDetail : (tracker.digestSummary ?? tracker.description);
          return (
            <>
              <div className="story-content">
                {displayHeadline && <p className={`story-headline ${story.paused ? 'story-headline-expanded' : ''}`} lang={headlineLang}>{displayHeadline}</p>}
              </div>
              {displayBriefing && (
                <div className={`story-briefing ${story.paused ? 'story-briefing-expanded' : ''}`}>
                  <div className="story-briefing-label">
                    <span className="story-briefing-dot" />
                    {t('story.briefing', locale)}
                    {story.slideIndex === 0 && tracker.digestSectionsUpdated && tracker.digestSectionsUpdated.length > 0 && (
                      <span className="story-briefing-sections">
                        {tracker.digestSectionsUpdated.length} {t('story.sectionsUpdated', locale)}
                      </span>
                    )}
                  </div>
                  {/* Digest summaries, event details and descriptions are English data. */}
                  <p className="story-briefing-text" lang={fallbackLang(locale, true)}>
                    {displayBriefing}
                  </p>
                </div>
              )}
            </>
          );
        })()}

        {/* KPI strip */}
        {tracker.topKpis.length > 0 && (
          <div className="story-kpis">
            {tracker.topKpis.slice(0, 3).map((kpi, i) => (
              <div key={i} className="story-kpi">
                <div className="story-kpi-value" style={{ color: KPI_COLORS[i % KPI_COLORS.length] }}>
                  {kpi.value}
                </div>
                <div className="story-kpi-label">{kpi.label}</div>
              </div>
            ))}
          </div>
        )}

        {/* Read more link (always visible) */}
        <a
          className="story-open-link"
          href={trackerHref(basePath, tracker.slug, locale)}
          onClick={(e) => e.stopPropagation()}
        >
          {t('story.readMore', locale)}
        </a>

        {/* Swipe hint */}
        <div className="story-swipe-hint">
          {story.paused ? t('story.tapToResume', locale) : t('story.swipeHint', locale)}
        </div>

        {/* Touch zones (hidden when paused to allow full card tap) */}
        {!story.paused && (
          <>
            <div className="story-touch-left" onClick={(e) => { e.stopPropagation(); story.goPrev(); }} />
            <div className="story-touch-right" onClick={(e) => { e.stopPropagation(); story.goNext(); }} />
          </>
        )}
      </div>
    </div>
  );
}

// ── Story Image Sub-component (3-tier fallback) ──

function StoryImage({ tracker, slideIndex = 0, locale }: { tracker: TrackerCardData; slideIndex?: number; locale: Locale }) {
  // URLs that failed to load — onError pushes the render down to the next
  // tier (media → OSM tile → gradient) instead of leaving a black box.
  const [failedUrls, setFailedUrls] = useState<Set<string>>(new Set());
  const markFailed = (url: string) =>
    setFailedUrls(prev => (prev.has(url) ? prev : new Set(prev).add(url)));

  // Tier 0: Slide-indexed event image (multi-slide stories)
  const slideImage = tracker.eventImages?.[slideIndex];
  if (slideImage && !failedUrls.has(slideImage.url)) {
    return (
      <>
        <img
          src={slideImage.url}
          alt={tracker.headline ?? tracker.shortName}
          className="story-image-map"
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => markFailed(slideImage.url)}
        />
        <div className="story-image-gradient" />
        <span className="story-image-attribution">
          {slideImage.source} &middot; T{slideImage.tier}
        </span>
      </>
    );
  }

  // Tier 1: Latest event media (single-image fallback)
  if (tracker.latestEventMedia && !failedUrls.has(tracker.latestEventMedia.url)) {
    const media = tracker.latestEventMedia;
    return (
      <>
        <img
          src={media.url}
          alt={tracker.headline ?? tracker.shortName}
          className="story-image-map"
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => markFailed(media.url)}
        />
        <div className="story-image-gradient" />
        <span className="story-image-attribution">
          {media.source} &middot; T{media.tier}
        </span>
      </>
    );
  }

  // Tier 2: the tracker's static map (marker drawn in it), else the OSM tile
  const tileUrl = cardMapUrls(tracker).find((u) => !failedUrls.has(u));
  if (tileUrl) {
    return (
      <>
        <img
          src={tileUrl}
          alt={tf('cc.mapNear', locale, { name: tracker.shortName })}
          className="story-image-map"
          loading="lazy"
          referrerPolicy={thumbReferrerPolicy(tileUrl)}
          onError={() => markFailed(tileUrl)}
        />
        {isOsmTile(tileUrl) && (
          <div className="story-map-markers">
            <div className="story-map-marker" style={{ top: '50%', left: '50%' }} />
          </div>
        )}
        <div className="story-image-gradient" />
      </>
    );
  }

  // Tier 3: Domain gradient + emoji
  return (
    <>
      <div
        className="story-image-map"
        style={{
          background: domainGradient(tracker.domain),
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          fontSize: '64px',
          width: '100%',
          height: '100%',
        }}
      >
        {tracker.icon ?? '?'}
      </div>
      <div className="story-image-gradient" />
    </>
  );
}
