import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildSeoIndex } from './seo-index';
import { projectionHash } from './locale-data';
import { sha256 } from './translation-memory';

const NOW = new Date('2026-12-08T12:00:00Z');
let root: string;

function write(rel: string, value: unknown) {
  const file = path.join(root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value));
}

function events(n: number, year: string) {
  return Array.from({ length: n }, (_, i) => ({ id: `e${i}`, year, title: 't' }));
}

beforeAll(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'seo-index-'));
  // healthy: 8 timeline events + 3 partition events = 11, latest partition 2026-12-07
  write('trackers/healthy/tracker.json', { slug: 'healthy', status: 'active' });
  write('trackers/healthy/data/timeline.json', [{ era: 'A', events: events(8, 'Jan 5, 2020') }]);
  write('trackers/healthy/data/events/2026-12-06.json', events(2, 'Dec 6'));
  write('trackers/healthy/data/events/2026-12-07.json', events(1, 'Dec 7'));
  write('trackers/healthy/data/events/2026-12-09.json', []); // empty partition: not an event day
  write('trackers/healthy/data/events/notes.json', events(5, '2026')); // not a partition

  // nine events, recent: thin by count
  write('trackers/sparse/tracker.json', { slug: 'sparse', status: 'active' });
  write('trackers/sparse/data/events/2026-12-01.json', events(9, 'Dec 1'));

  // live, many events, newest 1853: thin by age
  write('trackers/history/tracker.json', { slug: 'history', status: 'active' });
  write('trackers/history/data/timeline.json', [{ era: 'B', events: events(20, 'Dec 30, 1853') }]);

  // coarse dates only: recent for the 90-day rule, but no lastmod
  write('trackers/coarse/tracker.json', { slug: 'coarse', status: 'active' });
  write('trackers/coarse/data/timeline.json', [{ era: 'C', events: events(12, '2026') }]);

  // historical, newest 1853: evergreen, indexed
  write('trackers/evergreen/tracker.json', { slug: 'evergreen', status: 'active', temporal: 'historical' });
  write('trackers/evergreen/data/timeline.json', [{ era: 'B', events: events(20, 'Dec 30, 1853') }]);

  // archived, otherwise healthy
  write('trackers/done/tracker.json', { slug: 'done', status: 'archived' });

  // archived with five events: thin by count
  write('trackers/tiny-done/tracker.json', { slug: 'tiny-done', status: 'archived' });
  write('trackers/tiny-done/data/events/2026-06-01.json', events(5, 'Jun 1'));
  write('trackers/done/data/events/2026-12-07.json', events(40, 'Dec 7'));

  // draft: no pages, not in the index
  write('trackers/wip/tracker.json', { slug: 'wip', status: 'draft' });

  // a stray file and a directory without tracker.json are ignored
  fs.writeFileSync(path.join(root, 'trackers', 'README.md'), 'x');
  fs.mkdirSync(path.join(root, 'trackers', 'empty-dir'));
});

afterAll(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

describe('buildSeoIndex', () => {
  it('counts timeline and partition events and dates them', () => {
    const idx = buildSeoIndex(root, NOW);
    expect(idx.trackers.get('healthy')).toEqual({
      slug: 'healthy', status: 'active', temporal: 'live', eventCount: 11,
      latestEventDate: '2026-12-07', lastmod: '2026-12-07', thin: null,
      dayCounts: new Map([['2020-01-05', 8], ['2026-12-06', 2], ['2026-12-07', 1]]),
    });
  });

  it('lists the events that are in Spanish, by the address of their English page', () => {
    // The memory holds one of the two events of the 10th; the file of the 11th is translated whole.
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'seo-index-es-'));
    const put = (rel: string, value: unknown) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), JSON.stringify(value)); };
    const ev = (id: string, title: string, year = 'Dec 10') => ({ id, year, title, detail: `${title}.`, type: 'diplomatic', active: false, sources: [] });
    const entries = Object.fromEntries(['One', 'One.'].map((en) => [sha256(en), { t: `${en} es`, d: '2026-12-10' }]));
    try {
      put('trackers/x/tracker.json', { slug: 'x', status: 'active' });
      put('trackers/x/data/events/2026-12-10.json', [ev('A_one', 'One'), ev('two', 'Two')]);
      const day = [ev('three', 'Three', '2026')];
      put('trackers/x/data/events/2026-12-11.json', day);
      put('trackers/x/data-es/events/2026-12-11.json', [{ ...day[0], title: 'Tres', detail: 'Tres.' }]);
      put('trackers/x/translation-hashes.json', { version: 3, locales: { es: { lastTranslated: '2026-12-11', hashes: { 'events/2026-12-11.json': projectionHash('events/2026-12-11.json', day) } } } });
      put('i18n/memory/es.json', { version: 1, locale: 'es', entries });
      expect([...buildSeoIndex(dir, NOW).spanishEvents!]).toEqual(['/x/events/2026-12-11-three/', '/x/events/2026-12-10-a-one/']);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('sums every non-draft tracker\'s events per day for the briefings', () => {
    const idx = buildSeoIndex(root, NOW);
    let expected = 0;
    for (const t of idx.trackers.values()) expected += t.dayCounts?.get('2026-12-07') ?? 0;
    expect(idx.briefingEvents?.get('2026-12-07')).toBe(expected);
    expect(expected).toBeGreaterThan(0);
  });

  it('applies the thin rule', () => {
    const idx = buildSeoIndex(root, NOW);
    expect(idx.trackers.get('sparse')?.thin).toBe('few-events');
    expect(idx.trackers.get('history')?.thin).toBe('stale');
    expect(idx.trackers.get('evergreen')?.thin).toBeNull();
    expect(idx.trackers.get('done')?.thin).toBeNull();
    expect(idx.trackers.get('tiny-done')?.thin).toBe('few-events');
    expect(idx.trackers.get('coarse')).toMatchObject({ thin: null, latestEventDate: '2026-12-08', lastmod: null });
  });

  it('leaves drafts out of the index and of the localized routes', () => {
    const idx = buildSeoIndex(root, NOW);
    expect(idx.trackers.has('wip')).toBe(false);
    expect([...idx.localizedSlugs].sort()).toEqual(['coarse', 'done', 'evergreen', 'healthy', 'history', 'sparse', 'tiny-done']);
  });

  it('fails loudly rather than returning an empty index', () => {
    expect(() => buildSeoIndex(path.join(root, 'nope'), NOW)).toThrow(/no trackers\/ directory/);
    const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'seo-index-empty-'));
    fs.mkdirSync(path.join(empty, 'trackers'));
    try {
      expect(() => buildSeoIndex(empty, NOW)).toThrow(/found no trackers/);
    } finally {
      fs.rmSync(empty, { recursive: true, force: true });
    }
  });

  it('reads the real trackers/ directory', () => {
    const idx = buildSeoIndex(process.cwd(), NOW);
    expect(idx.trackers.size).toBeGreaterThan(50);
    const iran = idx.trackers.get('iran-conflict');
    expect(iran?.eventCount).toBeGreaterThan(100);
    expect(iran?.lastmod).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});
