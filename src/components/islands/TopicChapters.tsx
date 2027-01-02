/**
 * A topic's history in chapters, with a map that follows (plan 2.3). It
 * replaces the strip of dots the timeline was: up to hundreds of events in one
 * horizontal line, none of which said where.
 *
 * - One chapter at a time: its name, its events and, beside them, the map with
 *   that chapter's window (time-window.ts): its places in full, what came
 *   before faint, what came after not drawn. The last chapter, months of days
 *   still being filed, maps the days its list shows and grows with it.
 * - The list of chapters is in the page's HTML; the events and the map come
 *   from the dashboard payload the main map already asked for.
 * - The map is a picture of the chapter: it takes no gesture, so it never
 *   holds the page's scroll, and what it shows is also in the list. The
 *   topic's own map, above, is the one to explore.
 * - `#chapter-3` opens the third. With motion off the map jumps.
 */
import TierPill from './shared/TierPill';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Map as LeafletMapInstance } from 'leaflet';
import { trackEvent } from '../../lib/analytics';
import { chapterFromHash, chapterHash, eventWhen, type Chapter } from '../../lib/chapters';
import { eventPermalink, spanishBase } from '../../lib/event-slug';
import type { PageMark } from '../../lib/tracker-data-payload';
import { withEventPlaces } from '../../lib/event-places-view';
import { englishLookup, fallbackLang } from '../../lib/fallback-lang';
import { frameForPoints } from '../../lib/map-declutter';
import { profileFeatures, type MapProfile } from '../../lib/map-profile';
import type { MapCategory } from '../../lib/map-utils';
import { sizedThumbnail, photoCredit, usableMedia } from '../../lib/media-utils';
import { scrollWithin } from '../../lib/scroll-within';
import { stateOutlet } from '../../lib/state-outlet';
import { outletName } from '../../lib/outlet-name';
import { paragraphs } from '../../lib/paragraphs';
import type { TimelineEvent } from '../../lib/schemas';
import { resolveEventDate } from '../../lib/timeline-utils';
import { t, tf, type Locale } from '../../i18n/translations';
import { useMotionPreference } from './shared/useMotionPreference';
import { useTrackerData } from './shared/useTrackerData';
import './topic-chapters.css';

const LeafletMap = lazy(() => import('./LeafletMap'));

/** Events shown before "Show more", and how many each press adds. */
const FIRST = 8;
const MORE = 20;
const THUMB_WIDTH = 480;

interface Props {
  trackerSlug: string;
  basePath: string;
  chapters: Chapter[];
  /** The chapter that is open at first: the last one in a country still followed. */
  openAt?: number;
  /** `/api/data/{slug}.json` or its localized sibling (trackerDataUrl()). */
  dataUrl: string;
  locale?: Locale;
  /** `dataUrl` is the English payload on a localized page: all of it is English text. */
  allEnglish?: boolean;
  categories?: MapCategory[];
  mapBounds?: { lonMin: number; lonMax: number; latMin: number; latMax: number };
  mapProfile?: MapProfile;
}

export default function TopicChapters({ trackerSlug, basePath, chapters, openAt = 0, dataUrl, locale = 'en', allEnglish = false, categories, mapBounds, mapProfile = 'neutral' }: Props) {
  const { data, error } = useTrackerData(dataUrl);
  const [at, setAt] = useState(openAt);
  const [listOpen, setListOpen] = useState(false);
  const [shown, setShown] = useState(FIRST);
  const root = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const { stillRef } = useMotionPreference();
  const total = chapters.length;
  const chapter = chapters[at];
  const nameOf = (c: Chapter) => c.name ?? t('chapters.daily', locale);

  useEffect(() => {
    const read = () => { const i = chapterFromHash(window.location.hash, total); if (i !== null) setAt(i); };
    read();
    window.addEventListener('hashchange', read);
    return () => window.removeEventListener('hashchange', read);
  }, [total]);

  // The list starts at the first chapter: bring the open one into sight.
  useEffect(() => {
    const current = openAt ? root.current?.querySelector<HTMLElement>('.chap-nav [aria-current]') : null;
    if (current) scrollWithin(current, { behavior: 'instant' });
  }, [openAt]);

  /** `follow`: the reader pressed "next" at the end of a chapter, so the next one starts at its top. */
  const open = useCallback((i: number, follow = false) => {
    setAt(i);
    setListOpen(false);
    window.history.replaceState(window.history.state, '', chapterHash(i));
    trackEvent('chapter_opened', { tracker_slug: trackerSlug, chapter: i + 1, of: total });
    if (follow) {
      heading.current?.focus({ preventScroll: true });
      root.current?.scrollIntoView({ behavior: stillRef.current ? 'instant' : 'smooth', block: 'start' });
    }
  }, [trackerSlug, total, stillRef]);

  /** The event's page in the page's language, where there is one. */
  const pageOf = (ev: TimelineEvent & PageMark) => {
    const day = locale === 'en' || ev.esPage ? resolveEventDate(ev.year) : null;
    return day ? eventPermalink(trackerSlug, day, ev.id, locale === 'en' ? basePath : spanishBase(basePath)) : undefined;
  };
  const english = useMemo(() => englishLookup(data?.englishFallback, allEnglish), [data, allEnglish]);
  const events = data?.timeline[at]?.events;
  // A story is told from its start (data.ts put it in order); the days still being filed, from today back.
  const rows = useMemo(() => (events ? (chapter.daily ? [...events].reverse() : events) : undefined), [events, chapter]);

  // Every place of the topic, the events its map places by their headline too.
  const drawn = useMemo(() => (data ? { ...withEventPlaces(data.mapPoints, categories ?? [], data.eventPlaces, data.events, locale), lines: data.mapLines } : null), [data, categories, locale]);
  // The window the map shows, and whether it is the days of the list instead of the whole chapter.
  const { win, listed } = useMemo(() => {
    const whole = { win: chapter.window, listed: false };
    const last = chapter.daily && rows?.length ? resolveEventDate(rows[Math.min(shown, rows.length) - 1].year) : null;
    if (!whole.win || !drawn || !last) return whole;
    const { end } = whole.win;
    const any = [...drawn.points, ...drawn.lines].some((x) => x.date >= last && x.date <= end);
    return any ? { win: { start: last, end }, listed: true } : whole;
  }, [chapter, rows, shown, drawn]);
  // Its places are named, and are what the map frames. A base is a place like any other here.
  const points = useMemo(() => (win && drawn ? drawn.points.filter((p) => p.date <= win.end).map((p) => (p.date >= win.start ? { ...p, showLabel: true } : { ...p, base: false })) : []), [drawn, win]);
  const lines = useMemo(() => (win && drawn ? drawn.lines.filter((l) => l.date <= win.end) : []), [drawn, win]);
  const here = useMemo(() => (win ? [
    ...points.filter((p) => p.date >= win.start).map((p) => ({ lat: p.lat, lon: p.lon })),
    ...lines.filter((l) => l.date >= win.start).flatMap((l) => [l.from, l.to].map(([lon, lat]) => ({ lat, lon }))),
  ] : []), [points, lines, win]);

  const [map, setMap] = useState<LeafletMapInstance | null>(null);
  const framed = useRef(false);
  useEffect(() => {
    if (!map) return;
    map.setMinZoom(1);
    const b = frameForPoints(here, mapBounds)?.bounds;
    if (!b) return;
    const box: [[number, number], [number, number]] = [[b.latMin, b.lonMin], [b.latMax, b.lonMax]];
    // Room around the places: their names are drawn above them, and are wider.
    const side = Math.min(100, map.getContainer().clientWidth * 0.12);
    const fit = { maxZoom: 9, paddingTopLeft: [side, 44] as [number, number], paddingBottomRight: [side, 20] as [number, number] };
    // The first view is where the map starts, not a flight from somewhere else.
    if (framed.current && !stillRef.current) map.flyToBounds(box, { duration: 0.9, ...fit });
    else map.fitBounds(box, { animate: false, ...fit });
    framed.current = true;
  }, [map, here, mapBounds, stillRef]);

  const [touched, setTouched] = useState<string | null>(null);
  useEffect(() => { setTouched(null); setShown(FIRST); }, [at]);

  // One chapter is the list alone: its map would be the topic's own, above.
  const mapped = total > 1 && !!drawn && (drawn.points.length > 0 || drawn.lines.length > 0);
  const features = useMemo(() => profileFeatures(mapProfile), [mapProfile]);

  return (
    <div ref={root} className="chap" data-testid="topic-chapters">
      {total > 1 && (
        <nav className={`chap-nav${listOpen ? ' is-open' : ''}`} aria-label={t('chapters.nav', locale)}>
          <button type="button" className="chap-toggle" aria-expanded={listOpen} onClick={() => setListOpen((v) => !v)}>
            {tf('chapters.all', locale, { n: total })}
          </button>
          <ol>
            {chapters.map((c, i) => (
              <li key={i}>
                <button type="button" aria-current={i === at ? 'step' : undefined} onClick={() => open(i)}>
                  <span className="chap-n" aria-hidden="true">{i + 1}</span>
                  <span className="chap-name en-mark" lang={c.lang}>{nameOf(c)}</span>
                  {c.when && <span className="chap-when">{c.when}</span>}
                </button>
              </li>
            ))}
          </ol>
        </nav>
      )}

      <div className="chap-body">
        {total > 1 && (
          <header className="chap-head">
            <p className="chap-count" aria-live="polite">{tf('chapters.of', locale, { i: at + 1, n: total })}{chapter.when && <> · {chapter.when}</>}</p>
            <h3 ref={heading} tabIndex={-1} lang={chapter.lang}>{nameOf(chapter)}</h3>
          </header>
        )}

        {mapped && (
          <figure className="chap-map">
            <div className="chap-map-box" aria-hidden="true" data-testid="chapter-map">
              <Suspense fallback={null}>
                <LeafletMap
                  passive
                  story
                  onMap={setMap}
                  points={points}
                  lines={lines}
                  categories={drawn.categories}
                  mapBounds={mapBounds}
                  timeWindow={win ?? undefined}
                  currentDate={win?.end}
                  features={features}
                  showFactCards={false}
                  onSelectPoint={(p) => setTouched(p.label)}
                  onSelectStack={(ids) => setTouched(points.filter((p) => ids.includes(p.id)).slice(0, 4).map((p) => p.label).join(' · '))}
                />
              </Suspense>
            </div>
            <figcaption>{touched ?? t(!here.length ? 'chapters.noPlaces' : listed ? 'chapters.mapNoteListed' : 'chapters.mapNote', locale)}</figcaption>
          </figure>
        )}

        {rows
          ? <Events rows={rows} shown={shown} onMore={() => setShown(shown + MORE)} locale={locale} pageOf={locale === 'en' || locale === 'es' ? pageOf : undefined} langOf={(ev) => fallbackLang(locale, english.event(ev.id))} />
          : <p className="topic-map-note" data-pagefind-ignore="" role={error ? 'alert' : undefined} aria-busy={!error}>{t(error ? 'trackerData.loadError' : 'timeline.loading', locale)}</p>}

        {total > 1 && (
          <div className="chap-turn">
            {at > 0 && <button type="button" onClick={() => open(at - 1, true)}><span>{t('chapters.prev', locale)}</span> <b lang={chapters[at - 1].lang}>{nameOf(chapters[at - 1])}</b></button>}
            {at < total - 1 && <button type="button" className="chap-next" onClick={() => open(at + 1, true)}><span>{t('chapters.next', locale)}</span> <b lang={chapters[at + 1].lang}>{nameOf(chapters[at + 1])}</b></button>}
          </div>
        )}
      </div>
    </div>
  );
}

/** `status: "unverified"` (E4-09): a breaking or deadly event below the sourcing bar. */
export function UnverifiedBadge({ locale }: { locale: Locale }) {
  return <span className="chap-ev-unsure" title={t('timeline.unverifiedHint', locale)} data-status="unverified">{t('timeline.unverified', locale)}</span>;
}

function Events({ rows, shown, onMore, locale, pageOf, langOf }: {
  rows: readonly TimelineEvent[];
  shown: number;
  onMore: () => void;
  locale: Locale;
  pageOf?: (ev: TimelineEvent) => string | undefined;
  langOf: (ev: TimelineEvent) => 'en' | undefined;
}) {
  const list = useRef<HTMLOListElement>(null);
  const more = () => {
    const from = shown;
    onMore();
    // The button moves down: the reader goes on from the first row it brought.
    requestAnimationFrame(() => list.current?.querySelectorAll<HTMLElement>('summary')[from]?.focus({ preventScroll: true }));
  };
  return (
    <>
      <ol className="chap-events" ref={list}>
        {rows.slice(0, shown).map((ev) => {
          const lang = langOf(ev);
          const page = pageOf?.(ev);
          const image = usableMedia(ev.media).find((m) => m.thumbnail);
          return (
            <li key={ev.id}>
              <details onToggle={(e) => { if (e.currentTarget.open) trackEvent('timeline_event_expanded', { event_title: ev.title, year: ev.year }); }}>
                <summary>
                  <span className="chap-ev-when">{eventWhen(ev.year, locale)}</span>
                  <span className="chap-ev-title en-mark" lang={lang}>{ev.title}</span>
                  {ev.status === 'unverified' && <UnverifiedBadge locale={locale} />}
                </summary>
                <div className="chap-ev-body">
                  {image && (
                    <figure>
                      <img
                        src={sizedThumbnail(image.thumbnail!, THUMB_WIDTH)} alt={image.caption ?? ''} width={240} height={135}
                        loading="lazy" decoding="async" referrerPolicy="no-referrer"
                        onError={(e) => { e.currentTarget.closest('figure')!.style.display = 'none'; }}
                      />
                      <figcaption>{t('site.photo', locale)}: {photoCredit(image)}</figcaption>
                    </figure>
                  )}
                  {paragraphs(ev.detail ?? '').map((p, i) => <p key={i} lang={lang}>{p}</p>)}
                  {(ev.sources ?? []).length > 0 && (
                    <p className="chap-ev-sources">
                      {t('chapters.sources', locale)}: {ev.sources.map((s, i) => (
                        <span key={i}>{i > 0 && ', '}{s.url ? <a href={s.url} target="_blank" rel="noopener noreferrer">{outletName(s.name)}</a> : outletName(s.name)}{stateOutlet(s, locale) && `, ${stateOutlet(s, locale)}`} <TierPill tier={s.tier} locale={locale} />{!s.url && ` · ${t('sources.noLink', locale)}`}</span>
                      ))}
                    </p>
                  )}
                  {page && <p><a href={page}>{t('chapters.eventPage', locale)}</a></p>}
                </div>
              </details>
            </li>
          );
        })}
      </ol>
      {rows.length > shown && <button type="button" className="chap-more" onClick={more}>{tf('chapters.more', locale, { n: Math.min(MORE, rows.length - shown), total: rows.length })}</button>}
    </>
  );
}
