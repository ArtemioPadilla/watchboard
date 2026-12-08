/**
 * Satellite catalogue groups for the globe's satellites layer, and where
 * their TLEs come from.
 *
 * The browser used to fetch each group straight from celestrak.org. CelesTrak
 * answers a repeat download of unchanged data from the same IP within two
 * hours with a 403, and some groups hang or reset instead; either way the
 * page logged a CORS error per group (five per globe view on desktop) and the
 * layer came up partly empty (review 2026-12, F-06). Now
 * `scripts/snapshot-tle.ts` downloads every group once per site deploy into
 * `public/_tle/` and the globe reads that same-origin copy. TLEs a day old
 * are far inside what SGP4 needs to draw an orbit on a globe.
 *
 * Pure data, no Cesium import: the snapshot script runs under Node.
 */

export type SatGroup = 'gps' | 'military' | 'recon' | 'starlink' | 'geo' | 'gnss';

export interface TleGroup {
  group: SatGroup;
  /** Upstream URL, fetched only by the snapshot script. */
  celestrakUrl: string;
  color: string;
  label: string;
}

export const TLE_GROUPS: readonly TleGroup[] = [
  { group: 'gps', celestrakUrl: 'https://celestrak.org/NORAD/elements/gp.php?GROUP=gps-ops&FORMAT=tle', color: '#00ffcc', label: 'GPS/NAVSTAR' },
  { group: 'military', celestrakUrl: 'https://celestrak.org/NORAD/elements/gp.php?GROUP=military&FORMAT=tle', color: '#ffcc00', label: 'Military' },
  { group: 'recon', celestrakUrl: 'https://celestrak.org/NORAD/elements/gp.php?GROUP=resource&FORMAT=tle', color: '#ff8844', label: 'Recon/EO' },
  // Supplemental endpoint — gp.php requires auth for large groups like Starlink.
  { group: 'starlink', celestrakUrl: 'https://celestrak.org/NORAD/elements/supplemental/sup-gp.php?FILE=starlink&FORMAT=tle', color: '#ffffff', label: 'Starlink' },
  { group: 'geo', celestrakUrl: 'https://celestrak.org/NORAD/elements/gp.php?GROUP=geo&FORMAT=tle', color: '#ff44ff', label: 'GEO/Defense' },
  { group: 'gnss', celestrakUrl: 'https://celestrak.org/NORAD/elements/gp.php?GROUP=gnss&FORMAT=tle', color: '#44ff44', label: 'GNSS' },
];

/** Directory under `public/` (and the site root) holding the snapshot. */
export const TLE_SNAPSHOT_DIR = '_tle';

/** Same-origin path of a group's snapshot, relative to the site base. */
export function tleSnapshotPath(group: SatGroup): string {
  return `${TLE_SNAPSHOT_DIR}/${group}.tle`;
}

/**
 * Count the complete three-line records in a TLE file. Used by the snapshot
 * script to refuse a body that is not TLE data (an HTML error page, CelesTrak's
 * plain-text "please limit requests" notice) instead of publishing it.
 */
export function countTleRecords(text: string): number {
  const lines = text.replace(/\r/g, '').split('\n').map(l => l.trimEnd()).filter(l => l.trim().length > 0);
  let n = 0;
  for (let i = 0; i + 2 < lines.length; ) {
    const l1 = lines[i + 1]?.trim() ?? '';
    const l2 = lines[i + 2]?.trim() ?? '';
    if (/^1 \d/.test(l1) && /^2 \d/.test(l2)) { n++; i += 3; } else { i += 1; }
  }
  return n;
}
