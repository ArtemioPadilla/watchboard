import { useMemo } from 'react';
import { GeoJSON, Pane, CircleMarker, Tooltip } from 'react-leaflet';
import L from 'leaflet';
import type { Frontline } from '../../lib/deepstate';
import type { GdacsFile } from '../../../scripts/lib/gdacs';
import type { GeoLayer } from '../../lib/geo-layer-schema';
import { staticLayerMeta } from '../../lib/geo-layer-schema';
import { radioIconSvgFor } from '../../lib/radio-icons';
import { textElement } from '../../lib/text-element';
import { GDACS_COLORS, MARK_DARK, MARK_LIGHT } from '../../lib/layer-colors';

interface Props {
  frontline?: Frontline | null;
  gdacs?: GdacsFile | null;
  /** Already scoped to the tracker's radioCountryCodes by the caller (IntelMap.tsx `scopedStatics`) — this component renders `statics` as-is, so there is one place that filters, not two. */
  statics?: { id: string; layer: GeoLayer }[];
  onSelectRadioFeature?: (properties: any) => void;
}


/** Leaflet renderers for the E5 layers; data comes from the same hooks as the globe. */
export default function GeoLayersLeaflet({ frontline, gdacs, statics = [], onSelectRadioFeature }: Props) {
  const frontlineFc = useMemo(() => frontline ? ({
    type: 'FeatureCollection' as const,
    features: frontline.polygons.map(p => ({
      type: 'Feature' as const,
      properties: { label: p.label, status: p.status, fill: p.fill, fillOpacity: p.fillOpacity, stroke: p.stroke },
      geometry: { type: 'Polygon' as const, coordinates: p.rings },
    })),
  }) : null, [frontline]);

  return (
    <>
      {frontlineFc && (
        <Pane name="frontline" style={{ zIndex: 350 }}>
          <GeoJSON
            key={`fl-${frontline?.id}`}
            data={frontlineFc as any}
            style={(f: any) => ({ color: f?.properties?.stroke, weight: 1, fillColor: f?.properties?.fill, fillOpacity: Math.min(0.5, (f?.properties?.fillOpacity ?? 0.3) + 0.1) })}
            onEachFeature={(f: any, layer: any) => layer.bindTooltip(textElement(`${f.properties.label} · DeepStateMAP ${frontline?.datetime ?? ''}`), { className: 'dark-tooltip', sticky: true })}
          />
        </Pane>
      )}
      {statics.map(({ id, layer }) => {
        const meta = staticLayerMeta(id);
        const color = meta?.color ?? MARK_LIGHT;
        const radioSvg = radioIconSvgFor(id);
        return (
          <Pane key={id} name={`static-${id}`} style={{ zIndex: 360 }}>
            <GeoJSON
              key={`${id}-${layer._provenance.retrievedAt}`}
              data={layer as any}
              style={() => ({ color, weight: 1.2, opacity: 0.7, fillColor: color, fillOpacity: 0.2 })}
              pointToLayer={(_f: any, latlng: any) => radioSvg
                ? L.marker(latlng, { icon: L.divIcon({ html: radioSvg, className: 'radio-map-icon', iconSize: [22, 22], iconAnchor: [11, 11] }), pane: `static-${id}` })
                : L.circleMarker(latlng, { pane: `static-${id}`, radius: 4, color: MARK_DARK, weight: 1, fillColor: color, fillOpacity: 0.9 })}
              onEachFeature={(f: any, l: any) => {
                const n = f?.properties?.name;
                // As text: Leaflet renders a string as HTML, and these names are
                // from datasets anyone can edit (src/lib/text-element.ts).
                if (n) l.bindTooltip(textElement(String(n)), { className: 'dark-tooltip', sticky: true });
                if ((id === 'radio-stations' || id === 'radio-towers') && onSelectRadioFeature) {
                  l.on('click', () => onSelectRadioFeature(f.properties));
                }
              }}
            />
          </Pane>
        );
      })}
      {gdacs && gdacs.alerts.map(a => (
        <CircleMarker
          key={a.id}
          center={[a.lat, a.lon]}
          radius={a.level === 'Red' ? 8 : 6}
          pathOptions={{ color: MARK_DARK, weight: 1, fillColor: GDACS_COLORS[a.level] ?? MARK_LIGHT, fillOpacity: 0.9 }}
        >
          <Tooltip className="dark-tooltip" sticky>
            <strong>GDACS {a.level} {a.eventType}</strong><br />{a.title}{a.severity ? <><br />{a.severity}</> : null}
          </Tooltip>
        </CircleMarker>
      ))}
    </>
  );
}
