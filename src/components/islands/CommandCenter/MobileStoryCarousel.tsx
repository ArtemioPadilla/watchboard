import { useRef, useEffect, useMemo, useState } from 'react';
import type { TrackerCardData } from '../../../lib/tracker-directory-utils';
import { formatShortDate, t, tf, trackerHref, type Locale } from '../../../i18n/translations';
import { useStoryState } from './useStoryState';
import MobileOnboarding from '../Onboarding/MobileOnboarding';
import { sayIn, useTrackerDetail, prefetchTrackerDetail } from './useTrackerDetail';
import { useMotionPreference } from '../shared/useMotionPreference';
import { formatAgo } from '../FreshnessBadge';
import { isNewTabClick } from '../../../lib/link-click';
import { localizedHeadline } from '../../../lib/fallback-lang';
import { domainGradient } from '../../../lib/domain-gradients';
import { cardMapUrls, isOsmTile, thumbReferrerPolicy } from '../../../lib/map-tile';
import { scrollWithin } from '../../../lib/scroll-within';
import { storiesToTell } from '../../../lib/told-stories';
import { takeOpenLinkFocus } from './keyboard-open';

interface Props {
  trackers: TrackerCardData[];
  basePath: string;
  followedSlugs?: string[];
  onToggleFollow: (slug: string) => void;
  /** The topic the reader chose: its card takes the place of the stories until it is closed. */
  selected?: TrackerCardData;
  onClose: () => void;
  /** The topic on the card, for the globe to go to. */
  onTrackerChange?: (slug: string) => void;
  /** The stories pass or wait: the globe over them does as they do. */
  onPlayingChange?: (playing: boolean) => void;
  /** False on a computer and in the other tab: the card is in the page's HTML and does nothing. */
  enabled?: boolean;
  locale: Locale;
}

const SWIPE_THRESHOLD_PX = 50;

/**
 * Under the globe on a phone: the topics as stories that pass by themselves,
 * or the card of the one the reader chose (plan 3.4). Each slide tells one
 * piece of news with its own day: first the topic's headline and the summary
 * written with it, then its latest events with a picture.
 */
export default function MobileStoryCarousel({ trackers, basePath, followedSlugs = [], onToggleFollow, selected, onClose, onTrackerChange, onPlayingChange, enabled = true, locale }: Props) {
  const { still } = useMotionPreference();
  // The reader's own choice wins over their system's.
  const [choice, setChoice] = useState<boolean | null>(null);
  const playing = choice ?? !still;
  useEffect(() => { onPlayingChange?.(playing); }, [playing, onPlayingChange]);
  // What passes by itself is recent and in the page's language; the topic the reader chose shows all it has.
  const [slidesBySlug, setSlidesBySlug] = useState<Record<string, { told: number; all: number }>>({});
  const story = useStoryState({ trackers, followedSlugs, selected, running: enabled && playing, slidesOf: (slug) => 1 + (slidesBySlug[slug]?.[selected ? 'all' : 'told'] ?? 0) });
  const { current, slide } = story;

  const { detail } = useTrackerDetail(enabled ? current?.slug : undefined);
  const told = useMemo(() => (detail && current ? storiesToTell(detail.stories, locale, current.lastUpdated) : []), [detail, current, locale]);
  useEffect(() => {
    if (detail) setSlidesBySlug((all) => (all[detail.slug] ? all : { ...all, [detail.slug]: { told: told.length, all: detail.stories.length } }));
  }, [detail, told]);
  const next = story.eligible[(story.index + 1) % Math.max(1, story.eligible.length)]?.slug;
  useEffect(() => { if (enabled && next) prefetchTrackerDetail(next); }, [enabled, next]);

  const slug = current?.slug;
  useEffect(() => { if (enabled && slug && !selected) onTrackerChange?.(slug); }, [enabled, slug, selected, onTrackerChange]);

  const circlesRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const circle = circlesRef.current?.querySelector<HTMLElement>('[aria-current]');
    if (circle && enabled) scrollWithin(circle, { behavior: still ? 'auto' : 'smooth', centerX: true });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug, enabled]);

  const openRef = useRef<HTMLAnchorElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (cardRef.current) cardRef.current.scrollTop = 0;
    if (enabled && selected && takeOpenLinkFocus(selected.slug)) openRef.current?.focus({ preventScroll: true });
  }, [enabled, selected]);

  const touch = useRef<{ x: number; y: number } | null>(null);
  const swipe = {
    onTouchStart: (e: React.TouchEvent) => { touch.current = { x: e.touches[0].clientX, y: e.touches[0].clientY }; },
    onTouchEnd: (e: React.TouchEvent) => {
      if (!touch.current || selected) return;
      const dx = touch.current.x - e.changedTouches[0].clientX;
      const dy = touch.current.y - e.changedTouches[0].clientY;
      touch.current = null;
      if (Math.abs(dx) > SWIPE_THRESHOLD_PX && Math.abs(dx) > Math.abs(dy)) story.skip(dx > 0 ? 1 : -1);
    },
  };

  const event = slide > 0 ? (selected ? detail?.stories : told)?.[slide - 1] : undefined;
  const words = useMemo(() => {
    if (!current) return null;
    if (event) return { headline: sayIn(locale, event.title)!, text: sayIn(locale, event.detail) };
    const h = localizedHeadline(locale, current.headline, current.ownHeadline);
    return { headline: { text: h.text ?? '', lang: h.lang }, text: sayIn(locale, detail?.summary) };
  }, [current, event, detail, locale]);

  if (!current || !words) return null;
  const href = trackerHref(basePath, current.slug, locale);
  const followed = followedSlugs.includes(current.slug);

  return (
    <div className="story-carousel">
      {/* Not on a computer: a second dialog behind the desktop tour stole its first Tab (A11Y-01 / F-05). */}
      {enabled && <MobileOnboarding />}
      {/* Each circle is a real link to its topic: a tap shows the story, a new-tab click or a crawler follows the link. */}
      <div className="story-circles" ref={circlesRef}>
        {story.eligible.map((x, i) => {
          const here = x.slug === current.slug;
          return (
            <a
              key={x.slug}
              className="story-circle"
              href={trackerHref(basePath, x.slug, locale)}
              aria-current={here ? 'true' : undefined}
              onClick={(e) => {
                if (isNewTabClick(e)) return;
                e.preventDefault();
                if (selected) onClose();
                story.goTo(i);
              }}
            >
              <span className={`story-circle-ring${here ? ' active' : story.seen.has(x.slug) ? ' seen' : ''}`}>
                <span className="story-circle-inner" aria-hidden="true">{x.icon ?? '?'}</span>
              </span>
              <span className="story-circle-label">{x.shortName}</span>
            </a>
          );
        })}
      </div>

      <div key={current.slug} ref={cardRef} className="story-card story-card-enter" data-testid="story-card" data-selected={selected ? '' : undefined} {...swipe}>
        <div className="story-header">
          <div className="story-avatar" aria-hidden="true">{current.icon ?? '?'}</div>
          <div className="story-meta">
            <h2 className="story-name">{current.shortName}</h2>
            <div className="story-date" suppressHydrationWarning>
              {event ? formatShortDate(event.day, locale) : formatAgo(Date.parse(current.lastUpdated), Date.now(), locale)}
              {story.slides > 1 && ` · ${tf('story.of', locale, { n: slide + 1, total: story.slides })}`}
            </div>
          </div>
          {selected && <button type="button" className="wb-pill wb-pill--icon" onClick={onClose} aria-label={t('cc.deselect', locale)}>×</button>}
        </div>

        <div className="story-image">
          <StoryImage key={`${current.slug}-${slide}`} tracker={current} media={event ? event.image : current.latestEventMedia} locale={locale} />
        </div>

        <div className="story-content">
          {words.headline.text && <a className="story-headline" lang={words.headline.lang} href={href}>{words.headline.text}</a>}
          {words.text && <p className="story-briefing-text" lang={words.text.lang}>{words.text.text}</p>}
        </div>

        {!event && current.topKpis.length > 0 && (
          <div className="story-kpis">
            {current.topKpis.slice(0, 3).map((kpi) => (
              <div key={kpi.label} className="story-kpi">
                <div className="story-kpi-value">{kpi.value}</div>
                <div className="story-kpi-label">{kpi.label}</div>
              </div>
            ))}
          </div>
        )}

        <div className="story-actions">
          {!selected && playing && <div className="story-progress" key={`${current.slug}-${slide}`} />}
          <button type="button" className="wb-pill wb-pill--icon" onClick={() => story.step(-1)} disabled={Boolean(selected) && slide === 0} aria-label={t('story.prev', locale)}>‹</button>
          {!selected && (
            <button type="button" className="wb-pill wb-pill--icon" onClick={() => setChoice(!playing)} aria-label={t(playing ? 'story.pause' : 'story.play', locale)} data-testid="story-toggle" data-paused={playing ? undefined : ''}>
              <span aria-hidden="true">{playing ? '❚❚' : '▶'}</span>
            </button>
          )}
          <button type="button" className="wb-pill wb-pill--icon" onClick={() => story.step(1)} disabled={Boolean(selected) && slide === story.slides - 1} aria-label={t('story.next', locale)}>›</button>
          <button
            type="button"
            className="wb-pill wb-pill--icon story-follow"
            aria-pressed={followed}
            onClick={() => onToggleFollow(current.slug)}
            aria-label={tf(followed ? 'sidebar.unfollow' : 'sidebar.follow', locale, { name: current.shortName })}
          >
            {followed ? '★' : '☆'}
          </button>
          <a ref={openRef} className="wb-pill wb-pill--main story-open-link" href={href}>{t('story.readMore', locale)}</a>
        </div>
      </div>
    </div>
  );
}

/** The slide's picture, else the topic's map, else its colours. */
function StoryImage({ tracker, media, locale }: { tracker: TrackerCardData; media?: { url: string; source: string }; locale: Locale }) {
  const [failed, setFailed] = useState(0);
  const url = [...(media ? [media.url] : []), ...cardMapUrls(tracker)][failed];
  if (!url) return <div className="story-image-map story-image-none" style={{ background: domainGradient(tracker.domain) }} aria-hidden="true">{tracker.icon ?? '?'}</div>;
  const isPicture = url === media?.url;
  return (
    <>
      <img
        src={url}
        alt={isPicture ? '' : tf('cc.mapNear', locale, { name: tracker.shortName })}
        className="story-image-map"
        loading="lazy"
        referrerPolicy={thumbReferrerPolicy(url)}
        onError={() => setFailed((n) => n + 1)}
      />
      {isPicture && <span className="story-image-attribution">{media!.source}</span>}
      {isOsmTile(url) && <div className="story-map-marker" />}
    </>
  );
}
