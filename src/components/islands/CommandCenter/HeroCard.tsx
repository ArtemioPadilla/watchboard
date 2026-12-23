import { memo } from 'react';
import type { TrackerCardData } from '../../../lib/tracker-directory-utils';
import { relativeTime } from '../../../lib/event-utils';
import { showsDayCount } from '../../../lib/day-count';
import { t, domainLabel, type Locale } from '../../../i18n/translations';
import { localizedHeadline } from '../../../lib/fallback-lang';
import { domainGradient } from '../../../lib/domain-gradients';

interface Props {
  tracker: TrackerCardData;
  isBroadcastFeatured: boolean;
  basePath: string;
  locale: Locale;
  onSelect: (slug: string) => void;
}

export default memo(function HeroCard({
  tracker,
  isBroadcastFeatured,
  basePath: _basePath,
  locale,
  onSelect,
}: Props) {
  const thumbUrl = tracker.latestEventMedia?.url ?? tracker.eventImages?.[0]?.url ?? null;
  const gradient = domainGradient(tracker.domain);
  const { text: headline, lang: headlineLang } = localizedHeadline(locale, tracker.headline, tracker.headlineEs);
  const source = tracker.latestEventMedia?.source;
  const tier = tracker.latestEventMedia?.tier;

  const handleClick = () => onSelect(tracker.slug);
  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onSelect(tracker.slug);
    }
  };

  return (
    <div
      className="cc-hero-card"
      role="button"
      tabIndex={0}
      onClick={handleClick}
      onKeyDown={handleKeyDown}
      // No aria-label: it replaced the card's visible text with "Open X
      // dashboard", so a voice-control user saying the headline matched
      // nothing (axe label-content-name-mismatch, A11Y-06). The name now
      // comes from the content, as for any button.
    >
      <div
        className="cc-hero-thumb"
        style={thumbUrl ? undefined : { background: gradient }}
      >
        {thumbUrl ? (
          <img
            src={thumbUrl}
            alt=""
            loading="lazy"
            referrerPolicy="no-referrer"
            onError={(e) => { (e.target as HTMLImageElement).style.display = 'none'; }}
          />
        ) : (
          <span className="cc-hero-thumb-icon">{tracker.icon ?? '?'}</span>
        )}
      </div>
      <div className="cc-hero-body">
        <div className="cc-hero-context">
          {showsDayCount(tracker.dayCount) && `${t('hero.day', locale)} ${tracker.dayCount} · `}
          {domainLabel(tracker.domain, locale)}
        </div>
        <div className="cc-hero-name-row">
          <span className="cc-hero-name">{tracker.shortName}</span>
          {isBroadcastFeatured && (
            <span className="cc-live" role="status" aria-label={t('cc.featuredByBroadcast', locale)}>{t('cc.live', locale)}</span>
          )}
        </div>
        {headline && <div className="cc-hero-headline" lang={headlineLang}>{headline}</div>}
        <div className="cc-hero-meta">
          {source && tier != null && (
            <span className="cc-hero-source">T{tier} · {source}</span>
          )}
          <span className="cc-hero-time" suppressHydrationWarning>
            {relativeTime(tracker.lastUpdated, locale)}
          </span>
        </div>
      </div>
    </div>
  );
});
