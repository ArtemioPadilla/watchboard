/**
 * SelectionCard — the one card for what is selected on the 2D map or the
 * globe (audit F1). Left of the map on desktop, a bottom sheet on phones.
 *
 * It replaces the 2D info panel and the globe's floating card carousel. A
 * pile of points on one spot is listed here ("4 items here") instead of
 * being fanned out on the map; picking one selects it alone.
 *
 * Actions, after Palantir Map's selection panel: Center, See on timeline,
 * Only this (hide everything else) / Show all.
 *
 * "Also in…" (audit F6): when the selected item's event shares a happening
 * with other trackers (AlsoInContext, from the dashboard payload), the card
 * lists their events with a link to each one's page.
 */
import TierPill from './TierPill';
import { useContext, useEffect, useId, useRef, type ReactNode } from 'react';
import type { MapLine, MapPoint } from '../../../lib/schemas';
import type { FlatEvent } from '../../../lib/timeline-utils';
import { buildCategoryIndex, formatLatLon, type MapCategoryDef } from '../../../lib/map-style';
import { eventHrefFor, holderUndated, sourcesOf, type MapSelection } from '../../../lib/map-selection';
import { weaponLabel, strikeStatusLabel } from '../map-helpers';
import { t, tf } from '../../../i18n/translations';
import { englishText, type InEnglish } from '../../../lib/map-english';
import { formatDate, formatPlaceDate } from '../../../lib/timeline-bar-utils';
import { isAncient } from '../../../lib/time-window';
import { useLocale } from '../../../i18n/useLocale';
import { alsoInHref, alsoInTitle, alsoInTrackerName } from '../../../lib/also-in';
import { spanishBase } from '../../../lib/event-slug';
import { AlsoInContext } from './AlsoInContext';
import CategoryMark from './CategoryMark';
import { isApprox } from '../../../lib/event-places-view';
import { countSpot } from '../../../lib/map-declutter';
import { timeState, type TimeWindow } from '../../../lib/time-window';
import './selection-card.css';

/** Something picked on the globe that is not tracker data (a quake, a satellite…). */
export interface GenericSelection {
  name: string;
  description?: string;
  position?: { lat: number; lon: number };
}

interface Props {
  /** Tracker data selected; null when `generic` is shown instead. */
  selection: MapSelection | null;
  generic?: GenericSelection | null;
  points: readonly MapPoint[];
  lines: readonly MapLine[];
  categories?: readonly MapCategoryDef[];
  events?: readonly FlatEvent[];
  /** The dates chosen: a pile lists what is inside them apart from what came before. */
  window?: TimeWindow;
  trackerSlug?: string;
  isolated: boolean;
  onClose: () => void;
  onCenter: () => void;
  onShowOnTimeline: (date: string) => void;
  onToggleIsolate: () => void;
  onPick: (sel: MapSelection) => void;
  /** Placement: beside the Leaflet map, over the globe, or inside the globe's mobile sheet. */
  variant: '2d' | '3d' | 'sheet';
  /** "How it unfolded" controls (ReplayBar), shown above the item while a replay runs. */
  replay?: ReactNode;
  /** Offered on a pile: replay its items in the order they happened. */
  onReplayPile?: () => void;
}

export default function SelectionCard({
  selection, generic, points, lines, categories, events = [], window: win, trackerSlug, isolated,
  onClose, onCenter, onShowOnTimeline, onToggleIsolate, onPick, variant, replay, onReplayPile,
}: Props) {
  const locale = useLocale();
  const index = buildCategoryIndex(categories);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const base = (import.meta as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? '/';

  const point = selection?.kind === 'point' ? points.find(p => p.id === selection.id) : undefined;
  const line = selection?.kind === 'line' ? lines.find(l => l.id === selection.id) : undefined;
  const pile = selection?.kind === 'stack'
    ? selection.ids.map(id => points.find(p => p.id === id)).filter((p): p is MapPoint => !!p)
    : [];
  const { counted, earlier } = countSpot(pile, p => !win || p.base === true || timeState(p.date, win) === 'in');
  const other = !selection && generic ? generic : null;

  // A new selection is announced to screen readers through the live region
  // below; focus stays on the map so arrow keys keep walking the markers.
  const announced = point?.label ?? line?.label ?? (pile.length ? tf('selection.stackCount', locale, { n: pile.length }) : other?.name ?? '');
  useEffect(() => { titleRef.current?.scrollIntoView?.({ block: 'nearest' }); }, [announced]);

  const cat = index.resolve(point?.cat ?? line?.cat ?? pile[0]?.cat ?? '');
  const dated = point?.date ?? line?.date ?? pile[0]?.date;
  const date = dated && !isAncient(dated) ? dated : undefined;
  const href = point ? eventHrefFor(point.id, events, trackerSlug, base)
    : line ? eventHrefFor(line.id, events, trackerSlug, base) : undefined;
  const alsoInIndex = useContext(AlsoInContext);
  const alsoHeadingId = useId();
  const also = alsoInIndex?.[point?.id ?? line?.id ?? ''];
  // The map's words are translated one by one (data.ts): the rest is English and says so.
  /** `lang` and class of a text of the point or line, with the class it has anyway. */
  const said = (part: 'name' | 'note', text: string | undefined, className?: string, item: InEnglish<MapPoint | MapLine> | undefined = point ?? line) => {
    const { lang, className: mark } = englishText(item, part, text, locale);
    return { lang, className: [className, mark].filter(Boolean).join(' ') || undefined };
  };
  const sources = sourcesOf(point?.id ?? line?.id ?? '', events);
  const sure = (c: string) => (c === 'high' || c === 'medium' || c === 'low' ? t(`confidence.${c}`, locale) : c);
  // A page in English opened from one that is not: say so in the link.
  const langOf = (to: string | undefined) => (locale === 'en' || !to || to.startsWith(spanishBase(base)) ? undefined : 'en');

  return (
    <aside className={`sel-card wb-panel sel-card--${variant}${pile.length ? ' sel-card--pile' : ''}`} aria-label={t('selection.region', locale)}>
      <div className="sel-card-sr" aria-live="polite">{announced ? tf('selection.announce', locale, { name: announced }) : ''}</div>
      <div className="sel-card-head">
        <span className="sel-card-cat">
          {other ? <span className="sel-card-dot" style={{ background: cat.color }} aria-hidden="true" /> : !pile.length && <CategoryMark family={cat.family} color={cat.color} />}
          {pile.length ? tf('selection.stackCount', locale, { n: pile.length }) : other ? t('selection.layerItem', locale) : cat.label}
        </span>
        <button type="button" className="sel-card-close" onClick={onClose} aria-label={t('selection.clear', locale)} title={t('selection.clear', locale)}>
          &times;
        </button>
      </div>

      <div className="sel-card-scroll">
      {replay}

      {point && (
        <>
          <h3 ref={titleRef} {...said('name', point.label, 'sel-card-title')}>{point.label}</h3>
          {point.sub && <p {...said('note', point.sub, 'sel-card-body')}>{point.sub}</p>}
          <div className="sel-card-meta">
            <TierPill tier={point.tier} locale={locale} name />
            {date && <span>{formatPlaceDate(date, locale)}</span>}
            <span>{formatLatLon(point.lat, point.lon)}</span>
          </div>
          {date && holderUndated(point, points) && <p className="sel-card-asof">{tf('selection.holderUndated', locale, { date: formatPlaceDate(date, locale) })}</p>}
          {point.asOf && (
            <p className="sel-card-asof">
              {tf('selection.asOf', locale, { date: formatDate(point.asOf.date, locale) })}{' · '}
              <a href={point.asOf.url} target="_blank" rel="noopener noreferrer">{point.asOf.name}</a>
            </p>
          )}
        </>
      )}

      {line && (
        <>
          <h3 ref={titleRef} {...said('name', line.label, 'sel-card-title')}>{line.label}</h3>
          <dl className="sel-card-facts">
            <dt>{t('map.time', locale)}</dt><dd>{formatPlaceDate(line.date, locale)}{line.time ? ` · ${line.time} UTC` : ''}</dd>
            {line.weaponType && <><dt>{t('selection.weapon', locale)}</dt><dd>{weaponLabel(line.weaponType, locale)}</dd></>}
            {line.platform && <><dt>{t('map.platform', locale)}</dt><dd {...said('name', line.platform)}>{line.platform}</dd></>}
            {(line.launched != null || line.intercepted != null) && (
              <><dt>{t('map.launched', locale)} / {t('map.intercepted', locale)}</dt><dd>{line.launched ?? '—'} / {line.intercepted ?? '—'}</dd></>
            )}
            {line.status && <><dt>{t('map.status', locale)}</dt><dd>{strikeStatusLabel(line.status, locale)}</dd></>}
            {line.damage && <><dt>{t('map.damage', locale)}</dt><dd {...said('name', line.damage)}>{line.damage}</dd></>}
            {line.casualties && <><dt>{t('map.casualties', locale)}</dt><dd {...said('name', line.casualties)}>{line.casualties}</dd></>}
            {line.confidence && <><dt>{t('selection.confidence', locale)}</dt><dd>{sure(line.confidence)}</dd></>}
          </dl>
          {line.notes && <p className="sel-card-body"><strong>{t('selection.notes', locale)}:</strong> <span {...said('note', line.notes)}>{line.notes}</span></p>}
        </>
      )}

      {sources.length > 0 && (
        <p className="sel-card-asof" data-testid="selection-sources">
          {t('selection.sources', locale)}: {sources.map((s, i) => <span key={s.url}>{i > 0 && ', '}<a href={s.url} target="_blank" rel="noopener noreferrer">{s.name}</a></span>)}
        </p>
      )}

      {other && (
        <>
          <h3 className="sel-card-title" ref={titleRef}>{other.name}</h3>
          {other.description && <p className="sel-card-body">{other.description}</p>}
          {other.position && (
            <div className="sel-card-meta"><span>{formatLatLon(other.position.lat, other.position.lon)}</span></div>
          )}
        </>
      )}

      {pile.length > 0 && (
        <>
          <p className="sel-card-hint" ref={titleRef}>{t('selection.stackHint', locale)}</p>
          {[counted, earlier].map((items, i) => items.length > 0 && (
            <div key={i} className="sel-card-part">
              {earlier.length > 0 && <h4 className="sel-card-part-h">{tf(i === 0 ? 'selection.stackNow' : 'selection.stackEarlier', locale, { n: items.length })}</h4>}
              <ul className="sel-card-list">
                {items.map(p => {
                  const c = index.resolve(p.cat);
                  const sub = isApprox(p) ? undefined : p.sub;
                  const [name, note] = [said('name', p.label, undefined, p), said('note', sub, undefined, p)];
                  // One "(in English)" a row, on the line that is never cut.
                  const above = name.lang && (name.className ?? note.className);
                  return (
                    <li key={p.id}>
                      <button type="button" onClick={() => onPick({ kind: 'point', id: p.id })}>
                        <CategoryMark family={c.family} color={c.color} />
                        <span className="sel-card-list-label">
                          <span lang={name.lang} className={above}>{p.label}</span>
                          {/* Four places with nearly one name: what happened in each. */}
                          {sub && <small lang={note.lang} className={above ? undefined : note.className}>{sub}</small>}
                        </span>
                        {!isAncient(p.date) && <span className="sel-card-list-date">{formatPlaceDate(p.date, locale)}</span>}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </>
      )}

      {also && also.entries.length > 0 && (
        <section className="sel-card-also" aria-labelledby={alsoHeadingId} data-testid="selection-also-in">
          <h4 className="sel-card-also-h" id={alsoHeadingId}>{t('graph.alsoIn', locale)}</h4>
          <ul className="sel-card-also-list">
            {also.entries.map(e => {
              const to = alsoInHref(e, base, locale);
              const title = alsoInTitle(e, locale);
              return (
                <li key={`${e.tracker}/${e.event}`}>
                  <span className="sel-card-also-tracker">{alsoInTrackerName(e, locale)}</span>
                  <span className="sel-card-also-date">{formatDate(e.date, locale)}</span>
                  {to
                    ? <a className="sel-card-also-title" href={to} hrefLang={langOf(to)} lang={title.lang}>{title.text}</a>
                    : <span className="sel-card-also-title" lang={title.lang}>{title.text}</span>}
                </li>
              );
            })}
          </ul>
          {also.total > also.entries.length && href && (
            <a className="sel-card-also-more" href={`${href}#also-in-heading`} hrefLang={langOf(href)}>
              {tf('selection.alsoInMore', locale, { n: also.total - also.entries.length })}
            </a>
          )}
        </section>
      )}

      </div>

      {/* Outside what scrolls: they were under the card's edge, with nothing to say so. */}
      <div className="sel-card-actions">
        {(!other || other.position) && <button type="button" className="wb-pill" onClick={onCenter}>{t('selection.center', locale)}</button>}
        {date && !other && <button type="button" className="wb-pill" onClick={() => onShowOnTimeline(date)}>{t('selection.showOnTimeline', locale)}</button>}
        {pile.length > 1 && onReplayPile && !replay && (
          <button type="button" className="wb-pill" onClick={onReplayPile} data-testid="selection-replay-pile">{t('selection.replayPile', locale)}</button>
        )}
        {!other && (
          <button type="button" className="wb-pill" onClick={onToggleIsolate} aria-pressed={isolated}>
            {isolated ? t('selection.showAll', locale) : t('selection.isolate', locale)}
          </button>
        )}
        {href && <a className="sel-card-link en-mark" href={href} hrefLang={langOf(href)}>{t('selection.openEvent', locale)} →</a>}
      </div>
    </aside>
  );
}
