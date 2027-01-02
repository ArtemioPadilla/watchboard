/**
 * The topic's map, on every screen (plan 2.1). It replaces two mounts of the
 * same map (the desktop column and the phone's MAP tab).
 *
 * - The data comes from the dashboard payload, on mount, not in the page: the
 *   page mounts it when the reader comes near. On a slow connection, or with
 *   the browser's data saver on, not even then: a button asks for it.
 * - On a touch screen one finger scrolls the page past the map and two move
 *   it; full screen gives it one-finger panning. Full screen is a fixed layer
 *   with the page behind it inert: iPhones have no Fullscreen API.
 * - On a phone the filter column and the rarer time controls open from two
 *   buttons, so the map itself is what shows.
 */
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import type { MapCategory } from '../../lib/map-utils';
import type { MapProfile } from '../../lib/map-profile';
import { useTrackerData } from './shared/useTrackerData';
import { AlsoInContext } from './shared/AlsoInContext';
import CategoryMark from './shared/CategoryMark';
import { buildCategoryIndex, filterCategories, OTHER_CATEGORY_ID } from '../../lib/map-style';
import { t, type Locale } from '../../i18n/translations';
import { withEventPlaces } from '../../lib/event-places-view';
import { mapInLocale } from '../../lib/map-english';
import { inertAround } from '../../lib/dialog-a11y';
import { isMapAddress } from '../../lib/home-client';

const IntelMap = lazy(() => import('./IntelMap'));

interface Props {
  trackerSlug: string;
  /** Payload URL (trackerDataUrl()); defaults to the English /api/data/{slug}.json. */
  dataUrl?: string;
  locale?: Locale;
  weatherPoints?: { lat: number; lon: number; label: string }[];
  liveLayers?: string[];
  staticLayers?: string[];
  categories?: MapCategory[];
  mapCenter?: { lon: number; lat: number };
  mapBounds?: { lonMin: number; lonMax: number; latMin: number; latMax: number };
  radioCountryCodes?: string[];
  /** resolveMapProfile(config): what the map draws besides the tracker's data. */
  mapProfile?: MapProfile;
  /** `temporal: historical`: no LIVE, no wall clock, opens on everything (time-window.ts). */
  isHistorical?: boolean;
  endDate?: string;
}

/** Something open over the map that takes Esc before full screen does. */
const TAKES_ESC = '.map-sheet-head, .sel-card, .map-dossier, .map-radio-card, .replay-bar, [data-testid="events-panel"]';

/** Data saver on, or a connection that takes many seconds for a map (Chromium says; others get the map). */
export function savesData(nav: { connection?: { saveData?: boolean; effectiveType?: string } } = navigator as never): boolean {
  const c = nav.connection;
  return !!c && (c.saveData === true || /^(slow-2g|2g|3g)$/.test(c.effectiveType ?? ''));
}

export default function TopicMap(props: Props) {
  const [asked, setAsked] = useState(false);
  const [wait, setWait] = useState<boolean | null>(null);
  // An address that is of the map asked for it already.
  useEffect(() => { setWait(savesData() && !isMapAddress(window.location)); }, []);
  const { locale = 'en' } = props;
  if (wait === false || asked) return <LoadedMap {...props} />;
  return (
    <div className="topic-map" data-testid="topic-map">
      <p className="topic-map-note">
        {wait ? <button type="button" className="wb-pill" onClick={() => setAsked(true)}>{t('map.load', locale)}</button> : t('map.loading', locale)}
      </p>
    </div>
  );
}

function LoadedMap({ trackerSlug, dataUrl, locale = 'en', categories, ...map }: Props) {
  const { data: served, error } = useTrackerData(dataUrl ?? `/api/data/${trackerSlug}.json`);
  const data = useMemo(() => served && { ...served, ...mapInLocale(served, locale) }, [served, locale]);
  const root = useRef<HTMLDivElement>(null);
  const [full, setFull] = useState(false);
  const [layers, setLayers] = useState(false);
  const [more, setMore] = useState(false);
  // Recent events placed from their titles (event-places.ts) join the points.
  const merged = useMemo(
    () => data ? withEventPlaces(data.mapPoints, categories ?? [], data.eventPlaces, data.events, locale) : null,
    [data, categories, locale],
  );

  useEffect(() => {
    const el = root.current;
    if (!full || !el) return;
    const undo = inertAround(el);
    document.documentElement.classList.add('topic-map-full');
    // Capture: the map's own Esc handlers run after this one looks at what is open.
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !el.querySelector(TAKES_ESC)) setFull(false);
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      document.documentElement.classList.remove('topic-map-full');
      undo();
      // Back where the reader was: the button they opened it with.
      el.querySelector<HTMLButtonElement>('.topic-map-expand')?.focus();
    };
  }, [full]);

  // The sheet of layers covers the map and its buttons: the focus goes in with
  // it and comes back, and Esc closes it before anything under it.
  useEffect(() => {
    const el = root.current;
    if (!layers || !el) return;
    el.querySelector<HTMLElement>('.map-sheet-head button')?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopImmediatePropagation();
      setLayers(false);
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      setTimeout(() => el.querySelector<HTMLElement>('.topic-map-narrow')?.focus({ preventScroll: true }), 0);
    };
  }, [layers]);

  const key = useMemo(() => {
    if (!merged || !data) return [];
    const index = buildCategoryIndex(merged.categories);
    const used = [...new Set([...merged.points, ...data.mapLines].map((x) => x.cat))];
    const has = new Set(used.map((c) => index.resolve(c).filterId));
    return filterCategories(merged.categories, used, t('map.otherCategory', locale)).filter((c) => has.has(c.id))
      .map((c) => ({ ...c, family: c.id === OTHER_CATEGORY_ID ? 'place' as const : index.resolve(c.id).family }));
  }, [merged, data, locale]);

  const cls = ['topic-map', full && 'is-full', layers && 'show-layers', more && 'show-more'].filter(Boolean).join(' ');
  return (
    <>
    <div ref={root} className={cls} data-testid="topic-map" {...(full ? { role: 'dialog', 'aria-modal': true, 'aria-label': t('map.sectionTitle', locale) } : {})}>
      {data && merged ? (
        <>
          <div className="topic-map-tools">
            <button type="button" className="topic-map-narrow wb-pill wb-pill--over" aria-expanded={layers} onClick={() => setLayers((v) => !v)}>{t('mobile.layers', locale)}</button>
            <button type="button" className="topic-map-narrow wb-pill wb-pill--over" aria-expanded={more} aria-label={t(more ? 'mobile.lessLabel' : 'mobile.moreLabel', locale)} onClick={() => setMore((v) => !v)}>{t(more ? 'mobile.less' : 'mobile.more', locale)}</button>
            <button type="button" className="topic-map-expand wb-pill wb-pill--over" onClick={() => setFull((v) => !v)}>{t(full ? 'map.exitFull' : 'map.full', locale)}</button>
          </div>
          <AlsoInContext.Provider value={data.alsoIn}>
            <Suspense fallback={<p className="topic-map-note">{t('map.loading', locale)}</p>}>
              <IntelMap
                {...map}
                trackerSlug={trackerSlug}
                points={merged.points}
                lines={data.mapLines}
                events={data.events}
                categories={merged.categories}
                pageScroll={!full}
                onCloseLayers={layers ? () => setLayers(false) : undefined}
              />
            </Suspense>
          </AlsoInContext.Provider>
        </>
      ) : (
        <p className="topic-map-note" role={error ? 'alert' : undefined}>{t(error ? 'trackerData.loadError' : 'map.loading', locale)}</p>
      )}
    </div>
    {key.length > 0 && (
      <ul className="topic-map-key" aria-label={t('map.key', locale)}>
        {key.map((c) => <li key={c.id}><CategoryMark family={c.family} color={c.color} />{c.label}</li>)}
      </ul>
    )}
    </>
  );
}
