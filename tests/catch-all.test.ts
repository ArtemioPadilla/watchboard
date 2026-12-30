/**
 * The drawer for news without a topic (tracker.json `catchAll`, other-news):
 * it takes what the triage sends and is nobody's subject. What would treat it
 * as a topic is listed here, one by one.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { loadAllTrackers } from '../src/lib/tracker-registry';
import { isPulsable } from '../scripts/self-heal/pulse';
import { buildRouteContext } from '../scripts/lib/story-queue';
import { loadTrackers } from '../scripts/story-queue';
import { loadInputs } from '../scripts/ci/prune-candidates';

const drawers = loadAllTrackers().filter((t) => t.catchAll);
const wf = (name: string) => readFileSync(`.github/workflows/${name}`, 'utf8');

describe('the drawer for news without a topic', () => {
  it('is one, active, with a history and nothing else', () => {
    expect(drawers.map((t) => t.slug)).toEqual(['other-news']);
    expect(drawers[0]).toMatchObject({ status: 'active', sections: ['hero', 'timeline'] });
  });

  it('is not researched at night, nor pulled forward, nor frozen for being quiet', () => {
    expect(wf('update-data.yml')).toContain("c.catchAll ? 'catch-all'");
    expect(isPulsable({ slug: 'x', status: 'active', catchAll: true } as Parameters<typeof isPulsable>[0])).toBe(false);
    expect(loadInputs('trackers').map((t) => t.slug)).not.toContain('other-news');
  });

  it('swallows no story of the queue: one folded into it would never be proposed again', () => {
    const { trackers } = loadTrackers();
    expect(buildRouteContext(trackers).indices.has('other-news')).toBe(false);
  });

  it('is where the triage sends what no topic covers', () => {
    const prompt = wf('hourly-scan.yml');
    expect(prompt).toContain('"update" of "other-news"');
    expect(prompt).toContain('`wide`, when present');
  });
});

describe('a name whose page a topic took', () => {
  it('still has its line for who followed it', async () => {
    const { loadNamesNow } = await import('../src/lib/names-now-node');
    const ids = new Set(loadNamesNow().map((n) => n.slug));
    for (const id of ['Q96', 'Q5771800', 'Q6126837']) expect(ids.has(id), id).toBe(true);
  }, 60_000);
});
