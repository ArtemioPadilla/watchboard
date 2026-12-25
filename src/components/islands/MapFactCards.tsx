import { useEffect, useRef } from 'react';
import { useMap } from 'react-leaflet';
import L from 'leaflet';
import type { MapPoint, MapLine } from '../../lib/schemas';
import type { FlatEvent } from '../../lib/timeline-utils';
import { factCardLabel, useFactCards } from './useFactCards';
import type { FactCard } from './useFactCards';

// ────────────────────────────────────────────
//  Types
// ────────────────────────────────────────────

interface Props {
  points: MapPoint[];
  events: FlatEvent[];
  lines: MapLine[];
  currentDate: string;
  maxCards?: number;
}

// ────────────────────────────────────────────
//  HTML builder
// ────────────────────────────────────────────

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
          .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function cardHtml(card: FactCard, withThumb: boolean): string {
  const thumbHtml = withThumb && card.thumbnail
    ? `<img class="fact-card-thumb" src="${esc(card.thumbnail)}" alt="" width="240" height="80" loading="lazy" decoding="async" referrerpolicy="no-referrer" />${card.credit ? `<div class="fact-card-credit">${esc(card.credit)}</div>` : ''}`
    : '';

  return `<div class="fact-card">
  <div class="fact-card-header">
    <span class="fact-card-category" style="color:${esc(card.categoryColor)}">${esc(factCardLabel(card.category))}</span>
    ${card.utcTime ? `<span class="fact-card-time">${esc(card.utcTime)}</span>` : ''}
  </div>
  <div class="fact-card-title">${esc(card.title)}</div>
  ${thumbHtml}
  <div class="fact-card-connector"></div>
</div>`;
}

const CARD_H_NO_THUMB = 52;
const CARD_H_THUMB = 154;
const CONNECTOR_H = 20;

/** Anchored by its height, so a card that loses its picture is drawn again, not cut. */
function cardIcon(card: FactCard, withThumb: boolean): L.DivIcon {
  return L.divIcon({
    className: 'fact-card-wrapper',
    html: cardHtml(card, withThumb),
    iconSize: [220, 0],
    iconAnchor: [110, (withThumb && card.thumbnail ? CARD_H_THUMB : CARD_H_NO_THUMB) + CONNECTOR_H],
  });
}

// ────────────────────────────────────────────
//  Component (renders nothing — imperative)
// ────────────────────────────────────────────

export default function MapFactCards({ points, events, lines, currentDate, maxCards }: Props) {
  const map = useMap();
  const markersRef = useRef<L.Marker[]>([]);
  const cards = useFactCards(points, events, lines, currentDate, maxCards);

  useEffect(() => {
    // Cleanup previous markers
    for (const marker of markersRef.current) {
      marker.remove();
    }
    markersRef.current = [];

    for (const card of cards) {
      const marker = L.marker([card.lat, card.lon], {
        icon: cardIcon(card, true),
        interactive: false,
        zIndexOffset: 1000,
      });

      marker.addTo(map);
      marker.getElement()?.querySelector('img')?.addEventListener('error', () => marker.setIcon(cardIcon(card, false)), { once: true });
      markersRef.current.push(marker);
    }

    return () => {
      for (const marker of markersRef.current) {
        marker.remove();
      }
      markersRef.current = [];
    };
  }, [map, cards]);

  return null;
}
