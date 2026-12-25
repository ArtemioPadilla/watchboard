/**
 * geo-layer-schema.ts — contract for static GeoJSON layers under
 * public/geo/layers/{id}.geojson (plan E5.H3).
 *
 * A static layer is a FeatureCollection with a `_provenance` block: where
 * it came from, under which license, when it was retrieved and how it was
 * transformed. The UI shows the retrieval date next to the toggle; the
 * refresh script (scripts/geo/refresh-layers.ts) is the only writer.
 */
import { OWN_LAYER_LICENSE } from './licence';
import { z } from 'zod';

/**
 * Per-country retrieval state for layers built from many per-country
 * queries (currently `radio-towers`). `retrievedAt` is the last successful
 * fetch for that country — carried forward unchanged while stale, `null` if
 * it has never succeeded. `.strict()` so an unknown status value (a typo,
 * or a future status nobody wired up validation for) fails loudly instead
 * of being silently accepted.
 */
export const CountryProvenanceSchema = z.object({
  retrievedAt: z.string().nullable(),
  count: z.number().int().nonnegative(),
  status: z.enum(['fresh', 'stale']),
}).strict();
export type CountryProvenance = z.infer<typeof CountryProvenanceSchema>;

/**
 * A country is unhealthy when its `retrievedAt` is `null` or older than
 * this many days (Global Constraints, "Health rule" — radio-refresh-hardening
 * plan). Single source of truth shared by `scripts/geo/refresh-layers.ts`
 * (`assessRadioTowerHealth`) and `src/lib/radio-freshness.ts` (the
 * `/sources` page) so the two never drift apart.
 */
export const RADIO_TOWERS_MAX_AGE_DAYS = 35;

export const GeoLayerProvenanceSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/),
  source: z.string().min(1),
  url: z.string().url(),
  license: z.string().min(1),
  attribution: z.string().min(1),
  retrievedAt: z.string().regex(/^\d{4}-\d{2}-\d{2}T/),
  transform: z.string().optional(),
  featureCount: z.number().int().nonnegative(),
  /** ISO2 → per-country retrieval state, populated by the radio-towers adapter's per-country merge. Optional: every other layer, and any radio-towers file written before this field existed, omits it. */
  countries: z.record(z.string(), CountryProvenanceSchema).optional(),
});
export type GeoLayerProvenance = z.infer<typeof GeoLayerProvenanceSchema>;

const Position = z.array(z.number()).min(2);
const GeometrySchema = z.object({
  type: z.enum(['Point', 'MultiPoint', 'LineString', 'MultiLineString', 'Polygon', 'MultiPolygon']),
  coordinates: z.union([Position, z.array(Position), z.array(z.array(Position)), z.array(z.array(z.array(Position)))]),
});

export const GeoLayerFeatureSchema = z.object({
  type: z.literal('Feature'),
  id: z.union([z.string(), z.number()]).optional(),
  properties: z.record(z.string(), z.unknown()).default({}),
  geometry: GeometrySchema,
});

export const GeoLayerSchema = z.object({
  type: z.literal('FeatureCollection'),
  _provenance: GeoLayerProvenanceSchema,
  features: z.array(GeoLayerFeatureSchema),
}).superRefine((layer, ctx) => {
  if (layer._provenance.featureCount !== layer.features.length) {
    ctx.addIssue({ code: 'custom', path: ['_provenance', 'featureCount'], message: `featureCount ${layer._provenance.featureCount} != features.length ${layer.features.length}` });
  }
});
export type GeoLayer = z.infer<typeof GeoLayerSchema>;

/** Display metadata for the toggles and the sources page. */
export interface StaticLayerMeta {
  id: string;
  label: string;
  color: string;
  kind: 'point' | 'line' | 'polygon';
  /** When true, renderers keep only features whose `properties.countryCode` is in the tracker's `map.radioCountryCodes` (src/lib/radio-icons.ts `filterByCountry`) before drawing — a bbox pad leaks hundreds of foreign stations/towers into a small theater, since every radio feature already carries an exact `countryCode`. Radio layers only — other static layers (nuclear plants, cables, chokepoints) render worldwide, and the homepage's radio-stations-global layer is also unfiltered. */
  filterByCountry?: boolean;
  /** Source and license as the layer file's `_provenance` states them (a test compares the two), so a panel can name them before the file is loaded. */
  source: string;
  license: string;
  url?: string;
}

export const STATIC_LAYERS: StaticLayerMeta[] = [
  { id: 'nuclear-plants', label: 'layers.nuclearPlants', color: '#ffcc00', kind: 'point', source: 'Wikidata', license: 'CC0 1.0', url: 'https://query.wikidata.org/' },
  { id: 'submarine-cables', label: 'layers.submarineCables', color: '#4fc3f7', kind: 'line', source: 'TeleGeography Submarine Cable Map', license: 'CC BY-NC-SA 3.0', url: 'https://www.submarinecablemap.com/' },
  { id: 'maritime-chokepoints', label: 'layers.chokepoints', color: '#ff8a65', kind: 'point', source: 'Watchboard curated (EIA "World Oil Transit Chokepoints", CIA World Factbook)', license: OWN_LAYER_LICENSE, url: 'https://www.eia.gov/international/analysis/special-topics/World_Oil_Transit_Chokepoints' },
  { id: 'radio-towers', label: 'layers.radioTowers', color: '#66ffcc', kind: 'point', filterByCountry: true, source: 'OpenStreetMap (Overpass API)', license: 'ODbL 1.0', url: 'https://www.openstreetmap.org/' },
  { id: 'radio-stations', label: 'layers.radioStations', color: '#ff66cc', kind: 'point', filterByCountry: true, source: 'radio-browser.info', license: 'PDDL 1.0 (directory); each stream is subject to its own broadcaster terms', url: 'https://www.radio-browser.info/' },
  { id: 'radio-stations-global', label: 'layers.radioStationsGlobal', color: '#ff66cc', kind: 'point', source: 'radio-browser.info', license: 'PDDL 1.0 (directory); each stream is subject to its own broadcaster terms', url: 'https://www.radio-browser.info/' },
];

export function staticLayerMeta(id: string): StaticLayerMeta | undefined {
  return STATIC_LAYERS.find(l => l.id === id);
}
