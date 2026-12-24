/** place-check-node.ts — the files place-check.ts reads, loaded once per process. */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { withReviewed, type KnownPlaces, type KnownSpot } from '../../src/lib/known-places.js';
import type { CountryCollection } from '../../src/lib/tracker-static-map.js';
import { checkPlaces, type PlacedItem, type PlacedLine, type PlaceIssue, type PlaceWorld } from './place-check.js';

interface Reviewed { places: Record<string, KnownSpot[]>; points: Record<string, Record<string, string>> }
/** The lists are this repository's; the trackers may be another folder's (tests, --root). */
const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = <T>(path: string): T => JSON.parse(readFileSync(path, 'utf8')) as T;
let world: PlaceWorld | null = null;
let reviewed: Reviewed | null = null;

function rows<T>(path: string): T[] {
  // A file that does not parse is the syntax check's to report.
  try { const v = read<unknown>(path); return Array.isArray(v) ? (v as T[]) : []; } catch { return []; }
}

export function trackerPlaceIssues(slug: string, root = '.'): PlaceIssue[] {
  reviewed ??= read<Reviewed>(join(REPO, 'src/data/reviewed-places.json'));
  world ??= {
    known: withReviewed(read<KnownPlaces>(join(REPO, 'src/data/known-places.json')), reviewed),
    countries: read<CountryCollection>(join(REPO, 'public/geo/countries-110m.json')),
  };
  const dir = join(root, 'trackers', slug);
  const country = existsSync(join(dir, 'tracker.json')) ? read<{ country?: string }>(join(dir, 'tracker.json')).country : undefined;
  return checkPlaces({
    points: rows<PlacedItem>(join(dir, 'data', 'map-points.json')).filter((p) => typeof p?.label === 'string'),
    lines: rows<PlacedLine>(join(dir, 'data', 'map-lines.json')).filter((l) => typeof l?.label === 'string' && Array.isArray(l.from) && Array.isArray(l.to)),
    country,
    exceptions: reviewed.points[slug],
  }, world);
}
