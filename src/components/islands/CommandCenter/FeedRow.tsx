import { memo, useRef, useEffect } from 'react';
import type { TrackerCardData } from '../../../lib/tracker-directory-utils';
import { relativeTime } from '../../../lib/event-utils';
import { t, trackerHref, type Locale } from '../../../i18n/translations';
import { describeFactors } from '../../../lib/activity-index';
import { isNewTabClick } from '../../../lib/link-click';
import { localizedHeadline } from '../../../lib/fallback-lang';
import { isKeyboardClick, requestOpenLinkFocus } from './keyboard-open';
import { scrollWithin } from '../../../lib/scroll-within';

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
  basePath,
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
      scrollWithin(rowRef.current);
    }
  }, [isHovered]);

  const { text: headline, lang: headlineLang } = localizedHeadline(locale, tracker.headline, tracker.headlineEs);

  // The row is not itself a button: it holds the follow/compare buttons, and
  // a role="button" with buttons inside is a nested-interactive violation
  // (134 on the homepage, audit A4) that screen readers flatten into one
  // control. The open control is a real link to the dashboard beside them
  // (audit 2026-12-19: the homepage linked to no tracker, so Google found no
  // internal links and readers could not open one in a new tab). A plain
  // click or Enter still selects the tracker on the globe; a middle click,
  // Ctrl/Cmd-click or "open in new tab" follows the link. Mouse clicks
  // anywhere else on the row still select, as before.
  const select = (shiftKey: boolean) => {
    if (shiftKey) onToggleCompare(tracker.slug);
    else onSelect(tracker.slug);
  };
  const href = trackerHref(basePath, tracker.slug, locale);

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
      <a
        href={href}
        className="cc-feed-open"
        data-testid="feed-row-open"
        onClick={(e) => {
          e.stopPropagation();
          if (isNewTabClick(e)) return;
          e.preventDefault();
          // Enter selects too; the expanded card then focuses its "Open
          // dashboard" link, so a second Enter opens the tracker.
          if (isKeyboardClick(e) && !e.shiftKey) requestOpenLinkFocus(tracker.slug);
          select(e.shiftKey);
        }}
      >
        <span className="cc-feed-icon" aria-hidden="true">{tracker.icon ?? ''}</span>
        <span className="cc-feed-body">
          <span className="cc-feed-top">
            <span className="cc-feed-name">{tracker.shortName}</span>
            {isLive && <span className="cc-feed-live-dot" role="img" aria-label={t('cc.live', locale)} />}
          </span>
          {headline && <span className="cc-feed-headline" lang={headlineLang}>{headline}</span>}
        </span>
      </a>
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
