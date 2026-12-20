import { describe, it, expect } from 'vitest';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  buildTrackerCatalog,
  recentSourceUrls,
  main,
  DESCRIPTION_MAX,
  URLS_PER_TRACKER,
} from '../../scripts/ci/hourly-triage-context';

function fixture(): string {
  const dir = mkdtempSync(join(tmpdir(), 'triage-ctx-'));
  const tracker = (slug: string, cfg: Record<string, unknown>, events: Record<string, unknown[]> = {}) => {
    mkdirSync(join(dir, slug, 'data', 'events'), { recursive: true });
    writeFileSync(join(dir, slug, 'tracker.json'), JSON.stringify(cfg));
    for (const [day, evs] of Object.entries(events)) {
      writeFileSync(join(dir, slug, 'data', 'events', `${day}.json`), JSON.stringify(evs));
    }
  };
  tracker('mh370', { slug: 'mh370', name: 'MH370 Search', description: 'Malaysia Airlines 370', status: 'active', temporal: 'live', domain: 'disaster', region: 'asia' }, {
    '2026-12-08': [{ id: 'a', sources: [{ name: 'Reuters', tier: 2, url: 'https://www.reuters.com/a' }] }],
    '2026-12-05': [{ id: 'b', sources: [{ name: 'AP', tier: 2, url: 'https://apnews.com/b' }, { name: 'X', tier: 4 }] }],
    '2026-12-01': [{ id: 'old', sources: [{ name: 'BBC', tier: 2, url: 'https://www.bbc.com/old' }] }],
  });
  tracker('mh17-shootdown', { slug: 'mh17-shootdown', name: 'MH17', description: 'x'.repeat(500), status: 'archived', temporal: 'historical' });
  // Unreadable config: skipped, not fatal.
  mkdirSync(join(dir, 'broken'), { recursive: true });
  writeFileSync(join(dir, 'broken', 'tracker.json'), '{not json');
  return dir;
}

const NOW = new Date('2026-12-08T12:00:00Z');

describe('buildTrackerCatalog', () => {
  it('lists every readable tracker with the fields the triage needs, archived ones marked', () => {
    const cat = buildTrackerCatalog(fixture());
    expect(cat.map((c) => [c.slug, c.status])).toEqual([
      ['mh17-shootdown', 'archived'],
      ['mh370', 'active'],
    ]);
    expect(cat[1]).toEqual({
      slug: 'mh370', name: 'MH370 Search', description: 'Malaysia Airlines 370',
      status: 'active', temporal: 'live', domain: 'disaster', region: 'asia',
    });
  });

  it('caps long descriptions', () => {
    const d = buildTrackerCatalog(fixture())[0].description;
    expect(d.length).toBe(DESCRIPTION_MAX);
    expect(d.endsWith('…')).toBe(true);
  });

  it('returns nothing for a missing directory', () => {
    expect(buildTrackerCatalog('/nonexistent/trackers')).toEqual([]);
  });
});

describe('recentSourceUrls', () => {
  it('collects the URLs cited in the last 3 days of partitions, newest first', () => {
    expect(recentSourceUrls(fixture(), NOW, 3)).toEqual({
      mh370: ['https://www.reuters.com/a', 'https://apnews.com/b'],
    });
  });

  it('caps the list per tracker', () => {
    const dir = fixture();
    const many = Array.from({ length: URLS_PER_TRACKER + 10 }, (_, i) => ({ id: `e${i}`, sources: [{ url: `https://example.org/${i}` }] }));
    writeFileSync(join(dir, 'mh370', 'data', 'events', '2026-12-07.json'), JSON.stringify(many));
    expect(recentSourceUrls(dir, NOW, 3).mh370).toHaveLength(URLS_PER_TRACKER);
  });
});

describe('main', () => {
  it('writes both files', () => {
    const out = mkdtempSync(join(tmpdir(), 'triage-out-'));
    const logs: string[] = [];
    expect(main(['--trackers', fixture(), '--out', out], NOW, (s) => logs.push(s))).toBe(0);
    expect(JSON.parse(readFileSync(join(out, 'tracker-catalog.json'), 'utf8'))).toHaveLength(2);
    expect(Object.keys(JSON.parse(readFileSync(join(out, 'hourly-context-urls.json'), 'utf8')))).toEqual(['mh370']);
    expect(logs.join('\n')).toMatch(/2 trackers \(1 active\)/);
  });

  it('fails on an empty catalog instead of handing the agent nothing', () => {
    const empty = mkdtempSync(join(tmpdir(), 'triage-empty-'));
    const logs: string[] = [];
    expect(main(['--trackers', empty, '--out', empty], NOW, (s) => logs.push(s))).toBe(1);
    expect(logs[0]).toMatch(/::error::/);
  });
});

describe('recentUnverifiedTitles (2026-12-20, round-3 audit agents #4)', () => {
  it('lists the titles of recent events marked unverified, per tracker', async () => {
    const { recentUnverifiedTitles } = await import('../../scripts/ci/hourly-triage-context');
    const dir = fixture();
    writeFileSync(join(dir, 'mh370', 'data', 'events', '2026-12-07.json'), JSON.stringify([
      { id: 'u', title: 'Debris found off Madagascar', status: 'unverified', sources: [] },
      { id: 'v', title: 'Search resumes', sources: [] },
    ]));
    writeFileSync(join(dir, 'mh370', 'data', 'events', '2026-11-20.json'), JSON.stringify([{ id: 'o', title: 'Old', status: 'unverified' }]));
    expect(recentUnverifiedTitles(dir, NOW, 3)).toEqual({ mh370: ['Debris found off Madagascar'] });
    const out = mkdtempSync(join(tmpdir(), 'triage-out-'));
    expect(main(['--trackers', dir, '--out', out], NOW, () => {})).toBe(0);
    expect(JSON.parse(readFileSync(join(out, 'hourly-context-unverified.json'), 'utf8'))).toEqual({ mh370: ['Debris found off Madagascar'] });
  });
});
