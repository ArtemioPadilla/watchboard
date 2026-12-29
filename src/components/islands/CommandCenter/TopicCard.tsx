import { memo, useEffect, useRef, useState } from 'react';
import { buildDateline, type TrackerCardData } from '../../../lib/tracker-directory-utils';
import { t, tf, trackerHref, type Locale, type TranslationKey } from '../../../i18n/translations';
import { localizedHeadline } from '../../../lib/fallback-lang';
import { TOPIC_FALLBACK_COLOR } from '../../../lib/home-globe-colors';
import { cardMapUrls, thumbReferrerPolicy } from '../../../lib/map-tile';
import { scrollWithin } from '../../../lib/scroll-within';
import { formatAgo } from '../FreshnessBadge';
import { takeOpenLinkFocus } from './keyboard-open';
import { sayIn, useTrackerDetail } from './useTrackerDetail';

interface Props {
  tracker: TrackerCardData;
  basePath: string;
  isFollowed: boolean;
  isCompared: boolean;
  onSelect: (slug: string | null) => void;
  onToggleFollow: (slug: string) => void;
  onToggleCompare: (slug: string) => void;
  locale: Locale;
}

/**
 * The chosen topic, in its place in the list: the one card it has on a
 * computer. On a phone it is the card under the globe (MobileStoryCarousel).
 */
export default memo(function TopicCard({ tracker, basePath, isFollowed, isCompared, onSelect, onToggleFollow, onToggleCompare, locale }: Props) {
  const cardRef = useRef<HTMLDivElement>(null);
  const openRef = useRef<HTMLAnchorElement>(null);
  const [failed, setFailed] = useState(0);
  const { detail } = useTrackerDetail(tracker.slug);

  // The reader chose it, here or on the globe: the list goes to it, once.
  useEffect(() => {
    if (cardRef.current) scrollWithin(cardRef.current);
    // From the keyboard, the next Enter opens the topic (round 2, #7).
    if (takeOpenLinkFocus(tracker.slug)) openRef.current?.focus({ preventScroll: true });
  }, [tracker.slug]);

  const { text: headline, lang } = localizedHeadline(locale, tracker.headline, tracker.ownHeadline);
  const summary = sayIn(locale, detail?.summary);
  const media = tracker.latestEventMedia;
  // The event's picture, then the topic's own map.
  const pictures = [...(media ? [media.url] : []), ...cardMapUrls(tracker)];
  const picture = pictures[failed];
  const state = tracker.status === 'archived' ? t('status.archived', locale)
    : tracker.temporal === 'historical' ? t('status.historical', locale)
    : formatAgo(Date.parse(tracker.lastUpdated), Date.now(), locale);

  return (
    <div ref={cardRef} className="cc-tracker-expanded" data-tracker-slug={tracker.slug} data-testid="topic-card">
      <div className="cc-sel-head">
        <span className="cc-sel-icon" aria-hidden="true">{tracker.icon}</span>
        <div>
          {/* The dot is the topic's colour, the one its marker has on the globe. */}
          <h3 className="cc-sel-name"><span className="cc-sel-dot" style={{ background: tracker.color || TOPIC_FALLBACK_COLOR }} aria-hidden="true" />{tracker.shortName}</h3>
          <p className="cc-sel-when">
            {[buildDateline(tracker, locale), tracker.region && t(`region.${tracker.region}` as TranslationKey, locale), state].filter(Boolean).join(' · ')}
          </p>
        </div>
        <button type="button" className="wb-pill wb-pill--icon cc-sel-close" onClick={() => onSelect(null)} aria-label={t('cc.deselect', locale)} title={t('cc.deselect', locale)}>×</button>
      </div>

      {headline && <p className="cc-sel-headline en-mark" lang={lang}>{headline}</p>}
      {summary && <p className="cc-sel-summary" lang={summary.lang}>{summary.text}</p>}

      {picture && (
        <div className="cc-sel-picture">
          <img
            key={picture}
            src={picture}
            alt={tf(picture === media?.url ? 'cc.latestImage' : 'cc.mapNear', locale, { name: tracker.shortName })}
            loading="lazy"
            referrerPolicy={thumbReferrerPolicy(picture)}
            onError={() => setFailed((n) => n + 1)}
          />
          {picture === media?.url && <span>{media.source}</span>}
        </div>
      )}

      {tracker.topKpis.length > 0 && (
        <div className="cc-kpi-row">
          {tracker.topKpis.map((k) => (
            <div key={k.label}>
              <span className="cc-kpi-value">{k.value}</span>
              <span className="cc-kpi-label">{k.label}</span>
            </div>
          ))}
        </div>
      )}

      <div className="cc-sel-actions">
        <button type="button" className="wb-pill" aria-pressed={isFollowed} onClick={() => onToggleFollow(tracker.slug)}>
          <span aria-hidden="true">{isFollowed ? '★' : '☆'}</span> {t(isFollowed ? 'status.following' : 'status.follow', locale)} <span className="sr-only">{tracker.shortName}</span>
        </button>
        <button type="button" className="wb-pill" aria-pressed={isCompared} onClick={() => onToggleCompare(tracker.slug)}>
          <span aria-hidden="true">{isCompared ? '◆' : '◇'}</span> {t('cc.compare', locale)} <span className="sr-only">{tracker.shortName}</span>
        </button>
        <a href={`${basePath.endsWith('/') ? basePath : `${basePath}/`}${locale === 'es' ? 'es/' : ''}graph/?node=t:${tracker.slug}`} hrefLang={locale === 'es' || locale === 'en' ? undefined : 'en'} className="wb-pill" data-testid="topic-network">{t('site.graph', locale)}</a>
        <a ref={openRef} href={trackerHref(basePath, tracker.slug, locale)} className="wb-pill wb-pill--main cc-open-link">
          {t('cc.openDashboard', locale)} <span aria-hidden="true">→</span>
        </a>
      </div>
    </div>
  );
});
