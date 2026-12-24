/**
 * E6-01: every RSS feed labels its AI-written items — the four endpoints run
 * for real (@astrojs/rss) against mocked tracker data, and the XML they
 * return is checked item by item. The light-scan feed is keyword scoring, not
 * AI: its items say "automated, unverified" and never "AI-generated".
 */
import { describe, it, expect, vi, afterEach, beforeAll, afterAll } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { disclosureLabel, methodologyUrl } from '../src/lib/ai-disclosure';

const TRACKER = { slug: 'test-tracker', name: 'Test Tracker', shortName: 'Test', status: 'active' };
const DIGESTS = [
  { date: '2026-12-07', title: 'Daily update', summary: 'Strikes resumed overnight.', sectionsUpdated: ['kpis'] },
  { date: '2026-12-06', title: 'Breaking update', summary: 'Ceasefire announced.', sectionsUpdated: ['kpis'], source: 'breaking' },
];

vi.mock('../src/lib/tracker-registry', () => ({
  loadAllTrackers: () => [TRACKER, { ...TRACKER, slug: 'draft', status: 'draft' }],
}));
vi.mock('../src/lib/data', () => ({ loadTrackerData: () => ({ digests: DIGESTS }) }));

const SITE = new URL('https://watchboard.dev');
const AI = disclosureLabel('ai', 'en');

// The endpoints take an APIContext; only `site` and `props` are read.
async function feed(mod: { GET: unknown }, props: unknown = {}): Promise<{ channel: string; items: string[] }> {
  const get = mod.GET as (ctx: unknown) => Promise<Response>;
  const xml = await (await get({ site: SITE, props })).text();
  const items = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map((m) => m[1]);
  const channel = xml.replace(/<item>[\s\S]*<\/item>/g, '');
  return { channel, items };
}

const description = (item: string) => item.match(/<description>([\s\S]*?)<\/description>/)?.[1] ?? '';

describe('RSS feeds carry the AI label (E6-01)', () => {
  beforeAll(() => { vi.useFakeTimers({ now: new Date('2026-12-08T12:00:00Z'), toFake: ['Date'] }); });
  afterAll(() => { vi.useRealTimers(); });

  it('/rss.xml: every item and the channel', async () => {
    const { channel, items } = await feed(await import('../src/pages/rss.xml'));
    expect(items).toHaveLength(2);
    for (const item of items) {
      expect(description(item)).toContain(AI);
      expect(description(item)).toContain(methodologyUrl());
    }
    expect(channel).toContain(AI);
  });

  it('/rss/breaking.xml', async () => {
    const { channel, items } = await feed(await import('../src/pages/rss/breaking.xml'));
    expect(items).toHaveLength(1);
    expect(description(items[0])).toContain('Ceasefire announced.');
    expect(description(items[0])).toContain(AI);
    expect(channel).toContain(AI);
  });

  it('/[tracker]/rss.xml', async () => {
    const { channel, items } = await feed(await import('../src/pages/[tracker]/rss.xml'), { config: TRACKER });
    expect(items).toHaveLength(2);
    for (const item of items) expect(description(item)).toContain(AI);
    expect(channel).toContain(AI);
  });

  describe('/rss/light-scan.xml', () => {
    afterEach(() => vi.restoreAllMocks());

    it('labels keyword-scored items automated and unverified, model-triaged ones AI', async () => {
      const dir = mkdtempSync(join(tmpdir(), 'rss-label-'));
      mkdirSync(join(dir, 'public', '_hourly'), { recursive: true });
      const candidate = (title: string) => ({
        title, url: `https://example.com/${encodeURIComponent(title)}`, source: 'Reuters', sourceTier: 2,
        matchedTracker: 'test-tracker', timestamp: '2026-12-07T10:00:00Z',
      });
      writeFileSync(join(dir, 'public', '_hourly', 'triage-log.json'), JSON.stringify({
        version: 1, lastPruned: '2026-12-01T00:00:00Z',
        entries: [
          { timestamp: '2026-12-07T10:00:00Z', candidate: candidate('Light one'), decision: 'update', reason: 'keyword score 0.9', confidence: 0.9, model: null, scanType: 'light' },
          { timestamp: '2026-12-07T09:00:00Z', candidate: candidate('Heavy one'), decision: 'defer', reason: 'needs a second source', confidence: 0.6, model: 'claude', scanType: 'heavy' },
        ],
      }));
      vi.spyOn(process, 'cwd').mockReturnValue(dir);

      const { channel, items } = await feed(await import('../src/pages/rss/light-scan.xml'));
      expect(items).toHaveLength(2);
      const light = items.find((i) => i.includes('Light one'))!;
      const heavy = items.find((i) => i.includes('Heavy one'))!;
      expect(description(light)).toContain('Automated, unverified');
      expect(description(light)).not.toContain(AI);
      expect(description(heavy)).toContain(AI);
      expect(channel).toContain('Automated, unverified');
      expect(channel).toContain(methodologyUrl());
    });
  });
});
