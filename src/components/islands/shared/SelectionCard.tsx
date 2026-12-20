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
 */
import { useEffect, useRef } from 'react';
import type { MapLine, MapPoint } from '../../../lib/schemas';
import type { FlatEvent } from '../../../lib/timeline-utils';
import { buildCategoryIndex, formatLatLon, type MapCategoryDef } from '../../../lib/map-style';
import { eventHrefFor, type MapSelection } from '../../../lib/map-selection';
import { tierClass, tierLabelFull, WEAPON_TYPE_LABELS, STATUS_LABELS } from '../map-helpers';
import { t, tf } from '../../../i18n/translations';
import { useLocale } from '../../../i18n/useLocale';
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
  trackerSlug?: string;
  isolated: boolean;
  onClose: () => void;
  onCenter: () => void;
  onShowOnTimeline: (date: string) => void;
  onToggleIsolate: () => void;
  onPick: (sel: MapSelection) => void;
  /** Placement: beside the Leaflet map, over the globe, or inside the globe's mobile sheet. */
  variant: '2d' | '3d' | 'sheet';
}

export default function SelectionCard({
  selection, generic, points, lines, categories, events = [], trackerSlug, isolated,
  onClose, onCenter, onShowOnTimeline, onToggleIsolate, onPick, variant,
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
  const other = !selection && generic ? generic : null;

  // A new selection is announced to screen readers through the live region
  // below; focus stays on the map so arrow keys keep walking the markers.
  const announced = point?.label ?? line?.label ?? (pile.length ? tf('selection.stackCount', locale, { n: pile.length }) : other?.name ?? '');
  useEffect(() => { titleRef.current?.scrollIntoView?.({ block: 'nearest' }); }, [announced]);

  const cat = index.resolve(point?.cat ?? line?.cat ?? pile[0]?.cat ?? '');
  const date = point?.date ?? line?.date ?? pile[0]?.date;
  const href = point ? eventHrefFor(point.id, events, trackerSlug, base)
    : line ? eventHrefFor(line.id, events, trackerSlug, base) : undefined;

  return (
    <aside className={`sel-card sel-card--${variant}`} aria-label={t('selection.region', locale)}>
      <div className="sel-card-sr" aria-live="polite">{announced ? tf('selection.announce', locale, { name: announced }) : ''}</div>
      <div className="sel-card-head">
        <span className="sel-card-cat">
          <span className="sel-card-dot" style={{ background: cat.color }} aria-hidden="true" />
          {pile.length ? tf('selection.stackCount', locale, { n: pile.length }) : other ? t('selection.layerItem', locale) : cat.label}
        </span>
        <button type="button" className="sel-card-close" onClick={onClose} aria-label={t('selection.clear', locale)} title={t('selection.clear', locale)}>
          &times;
        </button>
      </div>

      {point && (
        <>
          <h3 className="sel-card-title" ref={titleRef}>{point.label}</h3>
          {point.sub && <p className="sel-card-body">{point.sub}</p>}
          <div className="sel-card-meta">
            <span className={`source-chip ${tierClass(point.tier)}`}>{tierLabelFull(point.tier)}</span>
            <span>{point.date}</span>
            <span>{formatLatLon(point.lat, point.lon)}</span>
          </div>
        </>
      )}

      {line && (
        <>
          <h3 className="sel-card-title" ref={titleRef}>{line.label}</h3>
          <dl className="sel-card-facts">
            <dt>{t('map.time', locale)}</dt><dd>{line.date}{line.time ? ` · ${line.time} UTC` : ''}</dd>
            {line.weaponType && <><dt>{t('selection.weapon', locale)}</dt><dd>{WEAPON_TYPE_LABELS[line.weaponType] ?? line.weaponType}</dd></>}
            {line.platform && <><dt>{t('map.platform', locale)}</dt><dd>{line.platform}</dd></>}
            {(line.launched != null || line.intercepted != null) && (
              <><dt>{t('map.launched', locale)} / {t('map.intercepted', locale)}</dt><dd>{line.launched ?? '—'} / {line.intercepted ?? '—'}</dd></>
            )}
            {line.status && <><dt>{t('map.status', locale)}</dt><dd>{STATUS_LABELS[line.status] ?? line.status}</dd></>}
            {line.damage && <><dt>{t('map.damage', locale)}</dt><dd>{line.damage}</dd></>}
            {line.casualties && <><dt>{t('map.casualties', locale)}</dt><dd>{line.casualties}</dd></>}
            {line.confidence && <><dt>{t('selection.confidence', locale)}</dt><dd>{line.confidence}</dd></>}
          </dl>
          {line.notes && <p className="sel-card-body"><strong>{t('selection.notes', locale)}:</strong> {line.notes}</p>}
        </>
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
          <ul className="sel-card-list">
            {pile.map(p => {
              const c = index.resolve(p.cat);
              return (
                <li key={p.id}>
                  <button type="button" onClick={() => onPick({ kind: 'point', id: p.id })}>
                    <span className="sel-card-dot" style={{ background: c.color }} aria-hidden="true" />
                    <span className="sel-card-list-label">{p.label}</span>
                    <span className="sel-card-list-date">{p.date}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      )}

      <div className="sel-card-actions">
        {(!other || other.position) && <button type="button" onClick={onCenter}>{t('selection.center', locale)}</button>}
        {date && !other && <button type="button" onClick={() => onShowOnTimeline(date)}>{t('selection.showOnTimeline', locale)}</button>}
        {!other && (
          <button type="button" onClick={onToggleIsolate} aria-pressed={isolated}>
            {isolated ? t('selection.showAll', locale) : t('selection.isolate', locale)}
          </button>
        )}
      </div>
      {href && <a className="sel-card-link" href={href}>{t('selection.openEvent', locale)} →</a>}
    </aside>
  );
}
