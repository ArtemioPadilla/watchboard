/**
 * Colours of what a layer draws: data, like the categories in map-style.ts, so
 * they live here and not in the components (DESIGN.md). One entry per layer,
 * read by the 2D map, its panel, the globe and its panel.
 */
export const LAYER_COLORS = {
  factCards: '#ffaa00',
  noFlyZones: '#e74c3c',
  gpsJamming: '#ff4444',
  internetBlackout: '#ff6644',
  flights: '#00aaff',
  militaryFlights: '#ffdd00',
  earthquakes: '#ff9900',
  weather: '#88ccff',
  terminator: '#4488aa',
  'gdacs-alerts': '#ff9100',
  'deepstate-frontline': '#c62828',
  satellites: '#00ffcc',
  ships: '#00ddaa',
  seismic: '#ff6644',
} as const;

/** The globe's own toggles (map-profile.ts GLOBE_LAYER_KEYS), by key. */
export const GLOBE_LAYER_COLORS: Record<string, string> = {
  groundTruth: LAYER_COLORS.factCards,
  nfz: LAYER_COLORS.noFlyZones,
  gpsJam: LAYER_COLORS.gpsJamming,
  internetBlackout: LAYER_COLORS.internetBlackout,
  satellites: LAYER_COLORS.satellites,
  flights: LAYER_COLORS.flights,
  ships: LAYER_COLORS.ships,
  quakes: LAYER_COLORS.seismic,
  weather: LAYER_COLORS.weather,
};
/** A sensor's cone and its lines to the ground. */
export const SENSOR_COLORS = { recon: '#ff8844', military: '#ffcc00', target: '#ff2244' } as const;
/** Satellites by orbit group (useSatellites.ts). */
export const SATELLITE_COLORS = { gps: '#00ffcc', military: '#ffcc00', recon: '#ff8844', starlink: '#ffffff', geo: '#ff44ff', gnss: '#44ff44' } as const;
/** Ships by what they are doing. */
export const SHIP_COLORS = { anchored: '#888888', underway: '#00ddaa', slow: '#00aa88' } as const;
/** Interference and outages by how strong the snapshot says they are. */
export const SEVERITY_COLORS = { high: '#ff2244', medium: '#ff6644', low: '#ff9944' } as const;
/** A tracker's own bases, ships and names on the globe. */
export const GLOBE_MARK_COLORS = { ship: '#00ccff', shipName: '#00eeff', base: '#4aa3df', name: '#e8e9ed', edge: '#0a0b0e' } as const;
/** The globe itself: space, sea, and the borders drawn on it. */
export const GLOBE_COLORS = { space: '#0a0b0e', sea: '#0d0f14', border: '#7f93b3', name: '#a9b8d0' } as const;
/** A mission: its path, the Moon, the Sun, the spacecraft and the forces on it. */
export const MISSION_COLORS = { path: '#60a5fa', moon: '#94a3b8', sun: '#fff4b8', sunEdge: '#ffdd00', craft: '#4ade80', exhaustStart: '#ff6600', exhaustEnd: '#ffaa00' } as const;
export const VECTOR_COLORS = { velocity: '#00ffaa', gravityEarth: '#ff9500', gravityMoon: '#bf7fff', thrust: '#ff3333' } as const;
/** Fact cards by what the event was. */
export const FACT_CARD_COLORS: Record<string, string> = { KINETIC: '#ff2244', INFRASTRUCTURE: '#ff8844', 'CIVILIAN IMPACT': '#ffaa00', ESCALATION: '#ff44ff' };

/** A static layer without a colour of its own. */
export const REFERENCE_LAYER_COLOR = '#4fc3f7';
/** The soft circle of an active front. */
export const FRONT_ZONE_COLOR = '#9b59b6';
/** Severity as GDACS states it. */
export const GDACS_COLORS: Record<string, string> = { Red: '#ff1744', Orange: '#ff9100' };
/** The ring of what is selected, and the edge of a mark that sits on the map. */
export const MARK_LIGHT = '#ffffff';
export const MARK_DARK = '#000000';
/** What an agent said of its own confidence in an event. */
export const CONFIDENCE_COLORS: Record<string, string> = { high: '#2ecc71', medium: '#f39c12', low: '#e74c3c' };
/** Behind the tiles while they load: the base map after its filter (global.css). */
export const MAP_BACKGROUND = '#0c0e13';
