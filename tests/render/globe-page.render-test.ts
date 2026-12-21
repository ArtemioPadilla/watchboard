/**
 * The tracker globe page used to hand the Cesium island the whole data set as
 * inline props: /iran-conflict/globe/ was 2.8 MB of HTML (587 KB gzipped)
 * on 2026-12-21, against 115 KB gzipped for the dashboard. Its loader now
 * fetches the dashboard payload and, for a mission, the trajectory
 * (CesiumGlobeLoader.tsx, /api/mission/{slug}.json).
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { gzipSync } from 'node:zlib';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { loadRenderers } from 'astro:container';
import { getContainerRenderer } from '@astrojs/react/container-renderer';
import GlobePage from '../../src/pages/[tracker]/globe.astro';
import { getStaticPaths as missionPaths, GET as missionGet } from '../../src/pages/api/mission/[tracker].json';
import { loadTrackerConfig } from '../../src/lib/tracker-registry';
import { MissionTrajectorySchema } from '../../src/lib/schemas';

const SITE = 'https://watchboard.dev';
const BUDGET_GZ = 30 * 1024;
const html = new Map<string, string>();

function islandProps(page: string): { name: string; props: string }[] {
  return [...page.matchAll(/<astro-island\b[^>]*>/g)].map((m) => {
    const url = /component-url="([^"]*)"/.exec(m[0])?.[1] ?? '';
    const props = (/\bprops="([^"]*)"/.exec(m[0])?.[1] ?? '').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
    return { name: url.split('/').pop()!.replace(/\.(tsx|jsx|js)$/, '').split('.')[0], props };
  });
}

beforeAll(async () => {
  const container = await AstroContainer.create({ renderers: await loadRenderers([getContainerRenderer()]) });
  for (const slug of ['iran-conflict', 'artemis-2']) {
    html.set(slug, await container.renderToString(GlobePage, {
      props: { config: loadTrackerConfig(slug) },
      params: { tracker: slug },
      request: new Request(`${SITE}/${slug}/globe/`),
    }));
  }
}, 120_000);

describe('tracker globe page', () => {
  for (const slug of ['iran-conflict', 'artemis-2']) {
    it(`${slug}: HTML is under 30 KB gzipped`, () => {
      const page = html.get(slug)!;
      const gz = gzipSync(page).length;
      console.log(`${slug}/globe/: ${page.length} B raw, ${gz} B gz`);
      expect(gz).toBeLessThan(BUDGET_GZ);
    });

    it(`${slug}: the island gets data URLs, not the data`, () => {
      const islands = islandProps(html.get(slug)!);
      expect(islands.map((i) => i.name)).toContain('CesiumGlobeLoader');
      expect(islands.map((i) => i.name)).not.toContain('CesiumGlobe');
      const props = islands.find((i) => i.name === 'CesiumGlobeLoader')!.props;
      expect(props).toContain(`"dataUrl":[0,"/api/data/${slug}.json"]`);
      for (const key of ['points', 'lines', 'events', 'kpis', 'missionTrajectory']) {
        expect(props, key).not.toContain(`"${key}":`);
      }
    });
  }

  it('only a tracker with a trajectory gets a mission URL', () => {
    const props = (slug: string) => islandProps(html.get(slug)!).find((i) => i.name === 'CesiumGlobeLoader')!.props;
    expect(props('artemis-2')).toContain('"missionUrl":[0,"/api/mission/artemis-2.json"]');
    expect(props('iran-conflict')).not.toContain('"missionUrl":[0,"');
  });

  it('/api/mission/ is built for artemis-2 and serves a valid trajectory', async () => {
    const paths = await (missionPaths as () => Promise<{ params: { tracker: string }; props: { config: unknown } }[]>)();
    expect(paths.map((p) => p.params.tracker)).toEqual(['artemis-2']);
    const res = await (missionGet as (ctx: unknown) => Response)({ props: paths[0].props });
    const body = await res.json();
    expect(MissionTrajectorySchema.safeParse(body).success).toBe(true);
  });
});
