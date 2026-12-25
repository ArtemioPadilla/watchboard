import { useEffect, useRef, useState } from 'react';
import { showsDayCount } from '../../../lib/day-count';
import { t, tf, domainLabel, trackerHref } from '../../../i18n/translations';
import { useLocale } from '../../../i18n/useLocale';
import type { TrackerCardData } from '../../../lib/tracker-directory-utils';
import type { Tour } from './useBroadcastMode';
import IslandErrorBoundary from '../shared/IslandErrorBoundary';
import { IslandErrorFallback } from '../shared/IslandErrorFallback';
import { useMotionPreference } from '../shared/useMotionPreference';
import { sizedThumbnail, SMALL_THUMB_WIDTH } from '../../../lib/media-utils';
import { localizedHeadline } from '../../../lib/fallback-lang';
import { cardMapUrls, thumbReferrerPolicy } from '../../../lib/map-tile';
import { isNewTabClick } from '../../../lib/link-click';
import { scrollWithin } from '../../../lib/scroll-within';

type TourTopic = Pick<TrackerCardData, 'slug' | 'shortName' | 'icon' | 'headline' | 'ownHeadline' | 'domain' | 'color' | 'topKpis' | 'latestEventMedia' | 'mapCenter' | 'dayCount' | 'isBreaking'>;

interface Props {
  tour: Tour<TourTopic>;
  /** The reader left the tour for a topic or a place of their own: its card is gone until they resume it. */
  left: boolean;
  /** Close the card and stop the tour. */
  onLeave: () => void;
  onPause: () => void;
  onResume: () => void;
  onOpenTopic: (slug: string) => void;
  basePath: string;
}

const HOVER_GRACE_MS = 500;

export default function BroadcastOverlay(props: Props) {
  return (
    <IslandErrorBoundary fallback={<IslandErrorFallback feature="the broadcast overlay" />}>
      <BroadcastOverlayInner {...props} />
    </IslandErrorBoundary>
  );
}

/** What the tour says over the globe: one button, the card of the topic it is on, and the line of headlines. */
function BroadcastOverlayInner({ tour, left, onLeave, onPause, onResume, onOpenTopic, basePath }: Props) {
  const locale = useLocale();
  const { still } = useMotionPreference();
  const { topic, queue, index, paused } = tour;

  const leaving = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(leaving.current), []);
  const { hold } = tour;
  const hover = {
    onMouseEnter: () => { clearTimeout(leaving.current); hold(true); },
    onMouseLeave: () => { leaving.current = setTimeout(() => hold(false), HOVER_GRACE_MS); },
  };

  const [failed, setFailed] = useState<ReadonlySet<string>>(new Set());
  const picture = topic && [topic.latestEventMedia?.url, ...cardMapUrls(topic)].find((u) => u && !failed.has(u));
  const headline = localizedHeadline(locale, topic?.headline, topic?.ownHeadline);
  const kpi = topic?.topKpis[0];

  // The line follows the tour. Client only: 139 headlines more in the page's HTML say nothing the list does not.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const current = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (current.current) scrollWithin(current.current, { behavior: still ? 'auto' : 'smooth', centerX: true });
  // `still` is read, not a trigger: toggling it must not scroll the line.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [topic?.slug]);

  return (
    <>
      <button
        type="button"
        className="wb-pill wb-pill--over broadcast-toggle"
        data-testid="tour-toggle"
        data-paused={paused || undefined}
        onClick={paused ? onResume : onPause}
      >
        <span aria-hidden="true">{paused ? '▶' : '❚❚'}</span> {t(paused ? 'broadcast.resumeTour' : 'broadcast.pauseTour', locale)}
      </button>

      {topic && !left && (
        <div className="broadcast-lower-third" data-testid="tour-card" {...hover}>
          <div className="broadcast-lt-accent" style={{ background: topic.color || 'var(--accent-blue)' }} />
          <div className="broadcast-lt-body">
            {picture && (
              <img
                key={picture}
                className="broadcast-lt-thumb"
                src={sizedThumbnail(picture, SMALL_THUMB_WIDTH)}
                alt=""
                width={64}
                height={64}
                loading="lazy"
                decoding="async"
                referrerPolicy={thumbReferrerPolicy(picture)}
                onError={() => setFailed((f) => new Set(f).add(picture))}
              />
            )}
            <div className="broadcast-lt-text">
              <div className="broadcast-lt-category">
                {domainLabel(topic.domain, locale)}{showsDayCount(topic.dayCount) && ` · ${tf('cc.dayN', locale, { n: topic.dayCount })}`}
              </div>
              <a
                className="broadcast-lt-open"
                href={trackerHref(basePath, topic.slug, locale)}
                onClick={(e) => { if (!isNewTabClick(e)) { e.preventDefault(); onOpenTopic(topic.slug); } }}
              >
                <span className="broadcast-lt-name">{topic.icon} {topic.shortName}</span>
                {headline.text && <span className="broadcast-lt-headline" lang={headline.lang}>{headline.text}</span>}
              </a>
              {kpi && (
                <div className="broadcast-lt-kpi">
                  <span className="broadcast-lt-kpi-value">{kpi.value}</span>
                  <span className="broadcast-lt-kpi-label">{kpi.label}</span>
                </div>
              )}
              <div className="broadcast-lt-progress" hidden={paused || tour.phase !== 'showing'}><div key={topic.slug} /></div>
            </div>
            <button type="button" className="broadcast-lt-close" onClick={onLeave} aria-label={t('broadcast.closeCard', locale)} title={t('broadcast.closeCard', locale)}>×</button>
          </div>
        </div>
      )}

      {/* The list again, passing by: for the eye and the mouse only (it was one Tab stop with 151 headlines). */}
      {mounted && queue.length > 0 && (
        <div id="tour-ticker" className="broadcast-ticker" aria-hidden="true" {...hover}>
          <div className="broadcast-ticker-track" tabIndex={-1}>
            {queue.map((x, i) => {
              const h = localizedHeadline(locale, x.headline, x.ownHeadline);
              return (
                <span
                  key={x.slug}
                  ref={i === index ? current : undefined}
                  className={`broadcast-ticker-item${i === index ? ' active' : ''}`}
                  onClick={() => onOpenTopic(x.slug)}
                >
                  {x.isBreaking && <span className="broadcast-ticker-breaking-tag">{t('cc.breaking', locale)}</span>}
                  {x.icon} {x.shortName} — <span lang={h.lang}>{h.text}</span>
                </span>
              );
            })}
          </div>
        </div>
      )}
    </>
  );
}
