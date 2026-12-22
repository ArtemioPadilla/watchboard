import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { failedSources, main, renderAct, renderNightly, renderTriage, RETRY_MAX } from './source-reading';

describe('rendered prompt text', () => {
  it('act: the breaking rule, write-from-source, second source, public text', () => {
    const t = renderAct();
    expect(t).toMatch(/every event is HIGH IMPACT/);
    expect(t).toMatch(/must be\s+in that text or in a page you fetched/);
    expect(t).toMatch(/SAME STORY/);
    expect(t).toMatch(/goes in `confidenceReason`/);
  });
  it('triage: unverified duplicates from another outlet are updates; summary dates', () => {
    const t = renderTriage();
    expect(t).toMatch(/hourly-context-unverified\.json/);
    expect(t).toMatch(/decide "update"/);
    expect(t).toMatch(/reported on/);
  });
  it('nightly: the rule without the breaking clause, and a retry list only when there is one', () => {
    expect(renderNightly([])).toMatch(/title that reports deaths/);
    expect(renderNightly([])).not.toMatch(/RETRY THESE SOURCES/);
    expect(renderNightly([{ url: 'https://www.bbc.com/news/x', status: 403, at: '2026-12-19T10:00:00Z' }])).toMatch(/RETRY THESE SOURCES[\s\S]*bbc\.com\/news\/x \(HTTP 403\)/);
  });
});

describe('failedSources (act run files → nightly retry)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'runs-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const run = (name: string, timestamp: string, sourceFetch: unknown[]) => writeFileSync(join(dir, name), JSON.stringify({ timestamp, sourceFetch }));
  mkdirSync(dir, { recursive: true });
  run('2026-12-19T10-00-00Z-yemen-conflict.json', '2026-12-19T10:00:00Z', [
    { url: 'https://www.bbc.com/news/a', kind: 'page', ok: false, status: 403 },
    { url: 'https://bsky.app/profile/reuters.com/post/1', kind: 'bluesky', ok: true, status: 200 },
    { url: 'https://news.google.com/rss/articles/x', kind: 'aggregator', ok: false },
  ]);
  run('2026-12-19T12-00-00Z-yemen-conflict.json', '2026-12-19T12:00:00Z', [{ url: 'https://www.bbc.com/news/a', kind: 'page', ok: false, status: 403 }, { url: 'https://www.lemonde.fr/b', kind: 'page', ok: false, error: 'timeout' }]);
  run('2026-12-10T12-00-00Z-yemen-conflict.json', '2026-12-10T12:00:00Z', [{ url: 'https://old.example/c', kind: 'page', ok: false }]);
  run('2026-12-19T12-00-00Z-saudi-arabia.json', '2026-12-19T12:00:00Z', [{ url: 'https://other.example/d', kind: 'page', ok: false }]);
  writeFileSync(join(dir, 'broken-yemen-conflict.json'), '{');

  it('keeps this tracker\'s failed non-aggregator sources in the window, newest first, once each', () => {
    expect(failedSources(dir, 'yemen-conflict', new Date('2026-12-17T00:00:00Z'))).toEqual([
      { url: 'https://www.bbc.com/news/a', status: 403, at: '2026-12-19T12:00:00Z' },
      { url: 'https://www.lemonde.fr/b', at: '2026-12-19T12:00:00Z' },
    ]);
    expect(failedSources(join(dir, 'missing'), 'yemen-conflict', new Date(0))).toEqual([]);
  });

  it('caps the list', () => {
    run('2026-12-19T13-00-00Z-cap.json', '2026-12-19T13:00:00Z', Array.from({ length: 20 }, (_, i) => ({ url: `https://x.example/${i}`, kind: 'page', ok: false })));
    expect(failedSources(dir, 'cap', new Date('2026-12-17T00:00:00Z'))).toHaveLength(RETRY_MAX);
  });

  it('main writes the file and refuses a bad slug', () => {
    const out = join(dir, 'out.txt');
    expect(main(['nightly', '--slug', 'yemen-conflict', '--runs', dir, '--out', out], new Date('2026-12-20T00:00:00Z'))).toBe(0);
    expect(readFileSync(out, 'utf8')).toMatch(/lemonde\.fr\/b/);
    expect(main(['nightly', '--slug', 'a";x', '--runs', dir, '--out', out])).toBe(2);
    expect(main(['nope', '--out', out])).toBe(2);
  });
});

describe('unverifiedEvents (nightly second-source list)', () => {
  it('lists recent unverified events with the direct, tier 1-3 outlets of their coverage not already cited', async () => {
    const { mkdtempSync, mkdirSync, writeFileSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const { unverifiedEvents, renderNightly } = await import('./source-reading');
    const root = mkdtempSync(join(tmpdir(), 'unv-'));
    mkdirSync(join(root, 'trackers/peru/data/events'), { recursive: true });
    mkdirSync(join(root, 'ontology/coverage'), { recursive: true });
    writeFileSync(join(root, 'trackers/peru/data/events/2026-12-18.json'), JSON.stringify([
      { id: 'quake', title: 'Quake strikes southern Peru', status: 'unverified', sources: [{ url: 'https://andina.com.pe/a' }] },
      { id: 'claim', title: 'Ministry blames neighbour', status: 'unverified', confidenceReason: 'The claim is denied by the other side.', sources: [{ url: 'https://reuters.com/y', tier: 2 }] },
      { id: 'fine', title: 'A verified event', sources: [{ url: 'https://reuters.com/x' }] },
    ]));
    writeFileSync(join(root, 'trackers/peru/data/events/2026-12-01.json'), JSON.stringify([{ id: 'old', title: 'Too old', status: 'unverified' }]));
    const item = (name: string, url: string, tier: number) => ({ outlet: name, name, url, headline: 'h', firstSeen: null, publishedAt: null, tier, lang: 'en', country: null, match: 'headline' });
    writeFileSync(join(root, 'ontology/coverage/2026-12.json'), JSON.stringify({ version: 1, month: '2026-12', updatedAt: null, stories: {
      'peru/quake': { tracker: 'peru', eventId: 'quake', date: '2026-12-18', updatedAt: null, items: [
        item('Andina', 'https://andina.com.pe/a', 3), item('AP', 'https://apnews.com/b', 2),
        item('Google News', 'https://news.google.com/rss/articles/x', 2), item('Blog', 'https://bsky.app/profile/x/post/y', 4),
      ] },
    } }));
    const list = unverifiedEvents(root, 'peru', new Date('2026-12-13T00:00:00Z'));
    expect(list.map((u) => u.id)).toEqual(['quake']);
    expect(list[0].candidates).toEqual([{ name: 'AP', tier: 2, url: 'https://apnews.com/b' }]);
    const text = renderNightly([], list);
    expect(text).toContain('SECOND SOURCE FOR THESE EVENTS');
    expect(text).toContain('AP (tier 2): https://apnews.com/b');
    expect(renderNightly([], [])).not.toContain('SECOND SOURCE');
  });
});
