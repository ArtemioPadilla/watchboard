/**
 * One layer of a map, to turn on or off: its dot (filled while on), its name,
 * the date of what it shows, how it is doing and how many it draws, with an
 * "i" that opens its source. The same row in the 2D map's panel, the globe's
 * panel and the globe's sheet on phones (DESIGN.md).
 */
import { useId, type ReactNode } from 'react';
import type { LayerOrigin } from '../../../lib/layer-groups';
import { LayerDate, LayerInfoButton, LayerInfoNote } from './LayerInfo';

export interface LayerRowProps {
  /** Layer key, on the button as `data-layer`. */
  id: string;
  name: string;
  color: string;
  on: boolean;
  onToggle: () => void;
  count?: number;
  /** Source and date behind the "i"; none = no "i". */
  origin?: LayerOrigin;
  infoOpen?: boolean;
  onInfo?: () => void;
  /** The live source's state, beside the count. */
  chip?: ReactNode;
  /** What the layer offers once it is on. */
  children?: ReactNode;
}

export default function LayerRow({ id, name, color, on, onToggle, count = 0, origin, infoOpen = false, onInfo, chip, children }: LayerRowProps) {
  const noteId = useId();
  return (
    <div className="map-layer-row" data-row={id}>
      <button type="button" className={`map-layer-item${on ? ' active' : ''}`} onClick={onToggle} aria-pressed={on} data-layer={id}>
        <span className="map-layer-dot" style={{ background: on ? color : 'transparent', borderColor: color }} />
        <span className="map-layer-text">
          <span className="map-layer-label">{name}</span>
          <LayerDate origin={origin} className="map-layer-date" />
        </span>
        {chip}
        {on && count > 0 && <span className="map-layer-count">{count}</span>}
      </button>
      {origin && onInfo && <LayerInfoButton name={name} open={infoOpen} onToggle={onInfo} controls={noteId} />}
      {infoOpen && origin && <LayerInfoNote id={noteId} origin={origin} />}
      {children && <div className="map-layer-more">{children}</div>}
    </div>
  );
}
