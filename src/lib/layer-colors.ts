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
} as const;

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
