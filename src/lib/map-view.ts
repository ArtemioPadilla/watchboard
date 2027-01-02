/** Where a flat map looks: its centre and its zoom. */
export interface MapView { lat: number; lon: number; zoom: number }

/** Less than this many pixels apart is the same view (Leaflet rounds a pan to whole pixels). */
const SAME_PX = 3;

/** Whether two views show the same: nobody moved the map between them. */
export function sameView(a: MapView | undefined, b: MapView): boolean {
  if (!a || Math.abs(a.zoom - b.zoom) > 0.01) return false;
  const degrees = (360 / (256 * 2 ** b.zoom)) * SAME_PX;
  return Math.abs(a.lat - b.lat) < degrees && Math.abs(a.lon - b.lon) < degrees;
}
