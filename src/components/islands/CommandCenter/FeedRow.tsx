import { memo, useRef, useEffect } from 'react';
import type { TrackerCardData } from '../../../lib/tracker-directory-utils';
import { relativeTime } from '../../../lib/event-utils';
import { t, type Locale } from '../../../i18n/translations';
import { describeFactors } from '../../../lib/activity-index';

interface Props {
  tracker: TrackerCardData;
  isHovered: boolean;
  isFollowed: boolean;
  isCompared: boolean;
  isLive: boolean;
  isDimmed: boolean;
  basePath: string;
  locale: Locale;
  onSelect: (slug: string | null) => void;
  onHover: (slug: string | null) => void;
  onToggleFollow: (slug: string) => void;
  onToggleCompare: (slug: string) => void;
}

export default memo(function FeedRow({
  tracker,
  isHovered,
  isFollowed,
  isCompared,
  isLive,
  isDimmed,
  basePath: _basePath,
  locale,
  onSelect,
  onHover,
  onToggleFollow,
  onToggleCompare,
}: Props) {
  const rowRef = useRef<HTMLDivElement>(null);

  // Auto-scroll into view when hovered (mirrors old TrackerRow behavior)
  useEffect(() => {
    if (isHovered && rowRef.current) {
      rowRef.current.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [isHovered]);

  const headline = (locale === 'es' && tracker.headlineEs) ? tracker.headlineEs : tracker.headline;

  // The row is not itself a button: it holds the follow/compare buttons, and
  // a role="button" with buttons inside is a nested-interactive violation
  // (134 on the homepage, audit A4) that screen readers flatten into one
  // control. The open action is a real <button> beside them; mouse clicks
  // anywhere else on the row still open it, as before.
  const select = (shiftKey: boolean) => {
    if (shiftKey) onToggleCompare(tracker.slug);
    else onSelect(tracker.slug);
  };

  return (
    <div
      ref={rowRef}
      className={`cc-feed-row${isLive ? ' cc-tracker-live' : ''}${isDimmed ? ' cc-feed-row-dim' : ''}`}
      data-tracker-slug={tracker.slug}
      data-domain={tracker.domain ?? ''}
      data-region={tracker.region ?? ''}
      onClick={(e) => select(e.shiftKey)}
      onMouseEnter={() => onHover(tracker.slug)}
      onMouseLeave={() => onHover(null)}
      title={tracker.shortName}
    >
      <button
        type="button"
        className="cc-feed-open"
        data-testid="feed-row-open"
        onClick={(e) => { e.stopPropagation(); select(e.shiftKey); }}
      >
        <span className="cc-feed-icon" aria-hidden="true">{tracker.icon ?? ''}</span>
        <span className="cc-feed-body">
          <span className="cc-feed-top">
            <span className="cc-feed-name">{tracker.shortName}</span>
            {isLive && <span className="cc-feed-live-dot" role="img" aria-label={t('cc.live', locale)} />}
          </span>
          {headline && <span className="cc-feed-headline">{headline}</span>}
        </span>
      </button>
      <div className="cc-feed-right">
        <span className="cc-feed-time" suppressHydrationWarning>
          {relativeTime(tracker.lastUpdated, locale)}
        </span>
        {tracker.activity && (
          <span
            className={`cc-feed-activity${tracker.activity.score >= 60 ? ' hot' : tracker.activity.score >= 30 ? ' warm' : ''}`}
            title={`${t('sidebar.activity', locale)} ${tracker.activity.score}/100${tracker.activityFactors ? ` · ${describeFactors({ factors: tracker.activityFactors as never, windowDays: tracker.activity.windowDays }) || '—'}` : ''}`}
            aria-label={`${t('sidebar.activity', locale)} ${tracker.activity.score}`}
            data-testid="activity-badge"
          >
            {tracker.activity.score}
          </span>
        )}
        <div className="cc-feed-actions">
          <button
            type="button"
            className={`cc-feed-action cc-feed-follow${isFollowed ? ' is-on' : ''}`}
            onClick={(e) => { e.stopPropagation(); onToggleFollow(tracker.slug); }}
            title={isFollowed ? t('sidebar.unfollow', locale) : t('sidebar.follow', locale)}
            aria-label={isFollowed ? t('sidebar.unfollow', locale) : t('sidebar.follow', locale)}
          >
            {isFollowed ? '★' : '☆'}
          </button>
          <button
            type="button"
            className={`cc-feed-action cc-feed-compare${isCompared ? ' is-on' : ''}`}
            onClick={(e) => { e.stopPropagation(); onToggleCompare(tracker.slug); }}
            title={isCompared ? t('sidebar.removeFromComparison', locale) : t('sidebar.addToComparison', locale)}
            aria-label={isCompared ? t('sidebar.removeFromComparison', locale) : t('sidebar.addToComparison', locale)}
          >
            {isCompared ? '◆' : '◇'}
          </button>
        </div>
      </div>
    </div>
  );
});
