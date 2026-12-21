/**
 * Static JSON endpoint — /api/mission/{slug}.json, the mission trajectory of a
 * space tracker's globe (artemis-2: 580 KB). The globe page used to inline it,
 * with every map point, line and event, as props of the Cesium island (2.8 MB
 * of HTML for /iran-conflict/globe/); its loader now fetches this file and
 * /api/data/{slug}.json instead (CesiumGlobeLoader.tsx). Only trackers with a
 * `data/mission-trajectory.json` get one.
 */
import type { APIRoute, GetStaticPaths } from 'astro';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { loadAllTrackers } from '../../../lib/tracker-registry';
import { loadTrackerData } from '../../../lib/data';

export const getStaticPaths: GetStaticPaths = () =>
  loadAllTrackers()
    .filter((t) => t.status !== 'draft' && t.globe?.enabled)
    .filter((t) => existsSync(join(process.cwd(), 'trackers', t.slug, 'data', 'mission-trajectory.json')))
    .map((t) => ({ params: { tracker: t.slug }, props: { config: t } }));

export const GET: APIRoute = ({ props }) => {
  const config = props.config;
  const trajectory = loadTrackerData(config.slug, config.eraLabel).missionTrajectory;
  // A file that fails its schema is dropped by loadTrackerData; say so rather
  // than serve a null the globe would take for "no mission".
  if (!trajectory) throw new Error(`${config.slug}: mission-trajectory.json did not parse`);
  return new Response(JSON.stringify(trajectory), {
    headers: { 'Content-Type': 'application/json' },
  });
};
