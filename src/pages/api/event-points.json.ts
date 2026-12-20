import type { APIRoute } from 'astro';
import { loadAllTrackers } from '../../lib/tracker-registry';
import { loadTrackerData } from '../../lib/data';
import { mostRecentPoints } from '../../lib/home-globe';

const DEFAULT_COLOR = '#3498db';
const MAX_POINTS_PER_TRACKER = 20;

interface EventPoint {
  lat: number;
  lon: number;
  color: string;
}

export const GET: APIRoute = async () => {
  const trackers = loadAllTrackers().filter((t) => t.status !== 'draft');

  const result: Record<string, EventPoint[]> = {};

  for (const tracker of trackers) {
    const data = loadTrackerData(tracker.slug);
    const color = tracker.color ?? DEFAULT_COLOR;
    // The homepage shows these for the selected tracker only (plan F3): its
    // most recent places, not the first twenty in file order.
    const points = mostRecentPoints(data.mapPoints, MAX_POINTS_PER_TRACKER);

    result[tracker.slug] = points.map((pt) => ({
      lat: pt.lat,
      lon: pt.lon,
      color,
    }));
  }

  return new Response(JSON.stringify(result), {
    headers: { 'Content-Type': 'application/json' },
  });
};
