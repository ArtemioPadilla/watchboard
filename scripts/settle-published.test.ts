import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { announces } from './lib/date-named';
import { exactTime, extractMeta } from './lib/source-text';
import { saysTheDay, settlePublished } from './settle-published';

const TODAY = '2026-12-24';
const NOW = Date.parse(`${TODAY}T20:00:00Z`);
const DAY = 'trackers/oil/data/events/2026-12-23.json';
const LINE = 'trackers/oil/data/timeline.json';
let root: string;
const put = (rel: string, v: unknown) => { mkdirSync(join(root, rel, '..'), { recursive: true }); writeFileSync(join(root, rel), typeof v === 'string' ? v : `${JSON.stringify(v, null, 2)}\n`); };
const get = (rel: string) => JSON.parse(readFileSync(join(root, rel), 'utf8'));
const git = (...a: string[]) => execFileSync('git', a, { cwd: root, stdio: 'pipe' });
const src = (url: string, over: object = {}) => ({ name: 'x', url, tier: 2, ...over });
const ev = (id: string, sources: object[], over: object = {}) => ({ id, year: 'Dec 23, 2026', title: 'Basra terminal halts tanker loading', type: 'economic', detail: 'Loading stopped.', sources, ...over });

const PAGES: Record<string, string> = {
  'https://a.com/timed': '<meta property="article:published_time" content="2026-12-23T09:10:00-05:00">',
  'https://a.com/day-only': '<meta property="article:published_time" content="2026-12-23"><script type="application/ld+json">{"datePublished":"2026-12-23T00:00:00Z"}</script>',
  'https://a.com/day-then-time': '<meta name="date" content="2026-12-23"><script type="application/ld+json">{"datePublished":"2026-12-23T14:30:00Z"}</script>',
  'https://a.com/tomorrow': '<meta property="article:published_time" content="2026-12-26T09:10:00Z">',
  'https://a.com/basra': '<p>The Basra terminal halted tanker loading on December 23, 2026, the port said.</p>',
  'https://a.com/other': '<p>The Basra terminal halted tanker loading this month. A summit opened on December 20, 2026.</p>',
};
const asked: string[] = [];
const GONE = new Set<string>();
const DOWN = new Set<string>();
const read = {
  fetchHtml: async (url: string) => { asked.push(url); if (GONE.has(url)) return { status: 404, html: '', finalUrl: url }; if (DOWN.has(url)) throw new Error('timeout'); return PAGES[url] ? { status: 200, html: PAGES[url], finalUrl: url } : { status: 403, html: '', finalUrl: url }; },
  fetchJson: async () => ({ status: 200, json: { thread: { post: { record: { text: 'Oil', createdAt: '2026-12-23T11:05:09.120Z' }, author: { handle: 'reuters.com' } } } } }),
};
const run = (over: object = {}) => settlePublished(root, { base: 'HEAD', today: TODAY, read, clock: () => NOW, pauseMs: 0, ...over });

beforeEach(() => {
  asked.length = 0; GONE.clear(); DOWN.clear();
  root = mkdtempSync(join(tmpdir(), 'published-'));
  put(DAY, [ev('old', [src('https://a.com/timed')])]);
  put(LINE, [{ era: 'All', events: [] }]);
  git('init', '-q'); git('add', '-A'); git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'base');
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('settle-published', () => {
  it('takes the time from the page or the post, never from the agent', async () => {
    put(DAY, [...get(DAY), ev('new', [
      src('https://a.com/timed', { publishedAt: '2026-12-23T01:02:03Z' }), src('https://a.com/day-only', { publishedAt: '2026-12-23T09:00:00Z' }),
      src('https://a.com/day-then-time'), src('https://bsky.app/profile/reuters.com/post/3n5abc'), src('https://a.com/refused', { publishedAt: 'soon' }), src('https://a.com/tomorrow'),
    ])]);
    await run();
    const times = get(DAY)[1].sources.map((s: { publishedAt?: string }) => s.publishedAt);
    expect(times).toEqual(['2026-12-23T14:10:00Z', undefined, '2026-12-23T14:30:00Z', '2026-12-23T11:05:09Z', undefined, undefined]);
    expect(await run()).toEqual(expect.arrayContaining([expect.objectContaining({ did: 'time' })]));
    expect(get(DAY)[1].sources[0].publishedAt).toBe('2026-12-23T14:10:00Z');
  });

  it('a feed item’s own time saves the request', async () => {
    put('public/_hourly/triage-log.json', { entries: [{ candidate: { url: 'https://a.com/refused?utm_source=rss', timestamp: '2026-12-23T08:00:00.000Z' } }] });
    put(DAY, [...get(DAY), ev('new', [src('https://a.com/refused')])]);
    await run();
    expect(get(DAY)[1].sources[0].publishedAt).toBe('2026-12-23T08:00:00Z');
    expect(asked).not.toContain('https://a.com/refused');
  });

  it('keeps the layout of the file, and leaves an older day alone', async () => {
    const old = 'trackers/oil/data/events/2026-12-10.json';
    put(DAY, JSON.stringify([ev('new', [src('https://a.com/timed')])]));
    put(old, [ev('past', [src('https://a.com/timed')], { year: 'Dec 10, 2026' })]);
    const before = readFileSync(join(root, old), 'utf8');
    await run();
    expect(readFileSync(join(root, DAY), 'utf8')).toMatch(/^\[\{"id":"new".*"publishedAt": "2026-12-23T14:10:00Z"\}\]\}\]$/);
    expect(readFileSync(join(root, old), 'utf8')).toBe(before);
  });

  it('--since fills what is already published', async () => {
    await run();
    expect(get(DAY)[0].sources[0].publishedAt).toBeUndefined();
    await run({ since: '2026-12-22' });
    expect(get(DAY)[0].sources[0].publishedAt).toBe('2026-12-23T14:10:00Z');
  });

  it('a new event without its day goes out when its source says it, and only it', async () => {
    const month = { year: 'December 2026' };
    put(LINE, [{ era: 'All', events: [ev('said', [src('https://a.com/basra')], month), ev('not-said', [src('https://a.com/other')], month), ev('dated', [src('https://a.com/basra')])] }]);
    const out = await run();
    expect(get(LINE)[0].events.map((e: { id: string }) => e.id)).toEqual(['not-said', 'dated']);
    expect(out.filter((o) => o.did === 'out')).toEqual([{ tracker: 'oil', id: 'said', did: 'out', url: 'https://a.com/basra' }]);
  });

  describe('another year’s story under this year’s date', () => {
    const page = (day: string, body = 'Fighters overran the base on May 11 and held it for hours.') => `<meta property="article:published_time" content="${day}T10:00:00Z"><p>${body}</p>`;
    const events = async (sources: object[], over: object = {}, pages: Record<string, string> = {}) => {
      Object.assign(PAGES, pages);
      put(DAY, [...get(DAY), ev('new', sources, over)]);
      put('trackers/oil/data/map-points.json', [{ id: 'new', label: 'Basra' }, { id: 'port', label: 'Port' }]);
      const out = await run();
      return { ids: get(DAY).map((e: { id: string }) => e.id), points: get('trackers/oil/data/map-points.json').map((e: { id: string }) => e.id), old: out.find((x) => x.did === 'out')?.old };
    };

    it('goes out with its map point: the page is a year old and names no day of this one', async () => {
      expect(await events([src('https://a.com/news/djibo-assault')], {}, { 'https://a.com/news/djibo-assault': page('2025-12-24', 'Fighters overran the base on December 23.') }))
        .toEqual({ ids: ['old'], points: ['port'], old: '2025-12-24' });
    });
    it('goes out by the address alone when it is a year old, even if the page refuses robots', async () => {
      expect((await events([src('https://a.com/2025/12/24/djibo-assault')])).ids).toEqual(['old']);
    });
    it('stays when one page is recent, when an old one announced the day, or when no page has a date', async () => {
      const pages = { 'https://a.com/news/background': page('2024-01-10'), 'https://a.com/news/today': page('2026-12-24'), 'https://a.com/news/agenda': page('2026-07-01', 'The port reopens on December 23.'), 'https://a.com/news/undated': '<p>The base fell.</p>' };
      expect((await events([src('https://a.com/news/background'), src('https://a.com/news/today')], {}, pages)).ids).toEqual(['old', 'new']);
      put(DAY, [ev('old', [])]);
      expect((await events([src('https://a.com/news/agenda')])).ids).toEqual(['old', 'new']);
      put(DAY, [ev('old', [])]);
      expect((await events([src('https://a.com/news/undated')])).ids).toEqual(['old', 'new']);
    });
    it('an invented address of this year saves nothing: a day in it counts only if the page answers', async () => {
      const made = 'https://a.com/news/2026/12/23/djibo-assault';
      GONE.add(made);
      expect((await events([src(made), src('https://a.com/2025/12/24/djibo-assault')])).ids).toEqual(['old']);
      put(DAY, [ev('old', [])]);
      GONE.clear(); DOWN.add(made);
      expect((await events([src(made), src('https://a.com/2025/12/24/djibo-assault')])).ids).toEqual(['old']);
      put(DAY, [ev('old', [])]);
      expect((await events([src(made)])).ids).toEqual(['old', 'new']);
    });
    it('an event that was already published is a person’s to correct', async () => {
      put(DAY, [ev('old', [src('https://a.com/2025/12/24/djibo-assault')])]);
      expect((await run()).filter((x) => x.did === 'out')).toEqual([]);
    });
  });
});

describe('a source that does not exist', () => {
  it('is taken off a new event, with its picture; one left with none goes out', async () => {
    GONE.add('https://a.com/404');
    put(DAY, [...get(DAY), ev('new', [src('https://a.com/404'), src('https://a.com/timed')], { media: [{ type: 'article', url: 'https://a.com/404' }] }), ev('made-up', [src('https://a.com/404')])]);
    const out = await run();
    expect(get(DAY).map((e: { id: string; sources: { url: string }[] }) => [e.id, e.sources.map((s) => s.url)])).toEqual([['old', ['https://a.com/timed']], ['new', ['https://a.com/timed']]]);
    expect(get(DAY)[1].media).toEqual([]);
    expect(out.filter((x) => x.did === 'gone')).toHaveLength(2);
    expect(asked.filter((u) => u === 'https://a.com/404')).toHaveLength(2);
  });
  it('a page that comes back, refuses robots or is down keeps its place, and so does a source already published', async () => {
    let first = true;
    const flaky = { ...read, fetchHtml: async (u: string) => (u === 'https://a.com/flaky' && first ? ((first = false), { status: 404, html: '', finalUrl: u }) : read.fetchHtml(u)) };
    DOWN.add('https://a.com/down'); GONE.add('https://a.com/timed');
    put(DAY, [ev('old', [src('https://a.com/timed'), src('https://a.com/flaky')]), ev('new', [src('https://a.com/refused'), src('https://a.com/down')])]);
    expect((await run({ read: flaky })).filter((x) => x.did === 'gone' || x.did === 'out')).toEqual([]);
    expect(get(DAY).map((e: { sources: object[] }) => e.sources.length)).toEqual([2, 2]);
  });
  it('an event whose support is gone is marked unverified', async () => {
    GONE.add('https://www.reuters.com/x');
    put(DAY, [...get(DAY), ev('new', [src('https://www.reuters.com/x'), src('https://t.me/x/1', { tier: 4 })])]);
    await run();
    expect(get(DAY)[1].status).toBe('unverified');
  });
});

it('an old page announces a day with its year, or with none when the next one is that day', () => {
  expect(announces('The show is on May 16, 2026.', '2026-05-16', '2025-01-13')).toBe(true);
  expect(announces('They play on May 16.', '2026-05-16', '2026-01-13')).toBe(true);
  expect(announces('The attack was on May 11.', '2026-05-11', '2025-05-12')).toBe(false);
  expect(announces('The attack was on May 11, 2025.', '2026-05-11', '2025-05-12')).toBe(false);
});

it('a time has an hour and a zone', () => {
  expect(['2026-12-23T14:10:00+02:00', 'Wed, 23 Dec 2026 14:10:00 GMT'].map(exactTime)).toEqual(['2026-12-23T12:10:00Z', '2026-12-23T14:10:00Z']);
  expect(['2026-12-23', '2026-12-23T14:10:00', '2026-12-23T00:00:00Z', '', undefined].map(exactTime)).toEqual(Array(5).fill(undefined));
  expect(extractMeta(PAGES['https://a.com/day-only'], 'https://a.com/').publishedAt).toBe('2026-12-23T00:00:00.000Z');
});
it('the day must be the event’s', () => expect(saysTheDay('Oil rose on December 20, 2026.', 'Basra terminal halts loading', '2026-12')).toBe(false));
