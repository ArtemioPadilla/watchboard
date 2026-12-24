import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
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
const read = {
  fetchHtml: async (url: string) => { asked.push(url); return PAGES[url] ? { status: 200, html: PAGES[url], finalUrl: url } : { status: 403, html: '', finalUrl: url }; },
  fetchJson: async () => ({ status: 200, json: { thread: { post: { record: { text: 'Oil', createdAt: '2026-12-23T11:05:09.120Z' }, author: { handle: 'reuters.com' } } } } }),
};
const run = (over: object = {}) => settlePublished(root, { base: 'HEAD', today: TODAY, read, clock: () => NOW, ...over });

beforeEach(() => {
  asked.length = 0;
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
});

it('a time has an hour and a zone', () => {
  expect(['2026-12-23T14:10:00+02:00', 'Wed, 23 Dec 2026 14:10:00 GMT'].map(exactTime)).toEqual(['2026-12-23T12:10:00Z', '2026-12-23T14:10:00Z']);
  expect(['2026-12-23', '2026-12-23T14:10:00', '2026-12-23T00:00:00Z', '', undefined].map(exactTime)).toEqual(Array(5).fill(undefined));
  expect(extractMeta(PAGES['https://a.com/day-only'], 'https://a.com/').publishedAt).toBe('2026-12-23T00:00:00.000Z');
});
it('the day must be the event’s', () => expect(saysTheDay('Oil rose on December 20, 2026.', 'Basra terminal halts loading', '2026-12')).toBe(false));
