import { describe, it, expect, vi, afterEach } from 'vitest';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SocialEngagementFileSchema, type SocialEngagementFile } from '../../src/lib/schemas';
import { loadVideoRecords, newBriefDays } from './social-engagement';
import {
  classifyFeed, classifyPost, aggregateBluesky, aggregateTelegram, applyUtm, utmTarget, weeklyHighlights,
  mergeWithPrevious, buildWeeklySummary, excerpt, alertSentAt, weeksBetween, windowStartOf, mondayOf,
  fetchAuthorFeed, collect, rkeyOf, notRecorded, telegramMembersSource, weekTotals, mergeHistory,
  type ClassifyContext, type FeedItem, type FeedPost, type ClassifiedPost,
} from './social-engagement';

const DID = 'at://did:plc:nul3cjuuve2xnf7xwzihjpyc/app.bsky.feed.post/';
const page = JSON.parse(readFileSync(join(__dirname, '../../tests/fixtures/social-engagement/author-feed-page.json'), 'utf8')) as { feed: FeedItem[] };
const byKey = (rkey: string) => page.feed.find((i) => i.post.uri.endsWith(rkey))!.post;

/** What the repo recorded for the fixture's posts (queue, video post record, triage log). */
const ctx = (over: Partial<ClassifyContext> = {}): ClassifyContext => ({
  queueKinds: new Map([
    [`${DID}3n4nwyzdvqh2b`, 'digest'], // Ebola digest, queue-2026-12-14.json
    [`${DID}3n4mi76n2ss2o`, 'thread'], // Watchboard Weekly root, queue-2026-12-14.json
  ]),
  // video-post-2026-12-15.json: the English cut; the Spanish one is posted 14 s later.
  videoPosts: [{ kind: 'video_daily', rkey: '3n4o6pmahzcs3', postedAt: Date.parse('2026-12-15T00:23:33.900Z') }],
  // triage log: the Reuters alert of 20:32.
  alertRecords: [{ url: 'https://bsky.app/profile/reuters.com/post/3n4nrf6ww5w2o', alertedAt: Date.parse('2026-12-14T20:32:06.036Z') }],
  ...over,
});

const post = (text: string, over: Partial<FeedPost['record']> = {}, links: string[] = []): FeedPost => ({
  uri: `${DID}x${Math.random().toString(36).slice(2, 10)}`,
  record: {
    createdAt: '2026-12-14T12:00:00.000Z', text, langs: ['en'],
    facets: links.map((uri) => ({ features: [{ $type: 'app.bsky.richtext.facet#link', uri }] })),
    ...over,
  },
  likeCount: 0, repostCount: 0, replyCount: 0, quoteCount: 0,
});

describe('classifying a real feed page', () => {
  const posts = classifyFeed(page.feed, ctx());
  const find = (rkey: string) => posts.find((p) => p.uri.endsWith(rkey))!;

  it('takes the kind from the queue entry that recorded the post', () => {
    expect(find('3n4nwyzdvqh2b')).toMatchObject({ kind: 'digest', rule: 'queue' });
  });

  it('tells the daily video by its record, and the Spanish cut by its send time', () => {
    expect(find('3n4o6pmahzcs3')).toMatchObject({ kind: 'video_daily', rule: 'video-record' });
    expect(find('3n4o6pzt47swq')).toMatchObject({ kind: 'video_daily', rule: 'video-record', langs: ['es'] });
  });

  it('recognises a light-scan alert from the triage log record, its utm_medium, or its label alone', () => {
    expect(find('3n4nrrqlvrsnw')).toMatchObject({ kind: 'alert', rule: 'alert-record' });
    expect(find('3n4lpin36mswr')).toMatchObject({ kind: 'alert', rule: 'alert-utm' });
    const bare = byKey('3n4lpin36mswr');
    expect(classifyPost({ ...bare, record: { ...bare.record, facets: [] } }, ctx())).toEqual({ kind: 'alert', rule: 'alert-label' });
  });

  it('falls back to the link utm_medium for a queue post the queue lost', () => {
    expect(find('3n4kz5smrqz2u')).toMatchObject({ kind: 'digest', rule: 'utm' });
  });

  it('folds the weekly thread into one post with the interactions of all its parts', () => {
    const root = find('3n4mi76n2ss2o');
    expect(root).toMatchObject({ kind: 'thread', threadPosts: 11, likes: 1, replies: 0 });
    // None of the eleven replies is counted as a post of its own.
    expect(posts.filter((p) => p.kind === 'reply')).toHaveLength(0);
    expect(posts).toHaveLength(page.feed.length - 11);
  });

  it('skips reposts of other accounts', () => {
    const repost = { post: post('someone else'), reason: { $type: 'app.bsky.feed.defs#reasonRepost' } };
    expect(classifyFeed([repost], ctx())).toHaveLength(0);
  });
});

describe('classifyPost rules beyond the fixture', () => {
  it('matches the redesigned alert wording and the Spanish label', () => {
    expect(classifyPost(post('🚨 Automated alert · Reuters\nSomething happened'), ctx()).kind).toBe('alert');
    expect(classifyPost(post('⚠️ Alerta automática sin verificar · Reuters'), ctx()).kind).toBe('alert');
  });

  it('matches an alert by utm_medium=alert even when its text changes completely', () => {
    const p = post('Strike on Hodeidah port, 7 dead (Reuters).', {}, ['https://watchboard.dev/yemen-conflict/?utm_source=bluesky&utm_medium=alert']);
    expect(classifyPost(p, ctx())).toEqual({ kind: 'alert', rule: 'alert-utm' });
  });

  it('matches an alert record by URL only within 30 minutes of the send', () => {
    const url = 'https://www.reuters.com/world/x/';
    const records = { alertRecords: [{ url, alertedAt: Date.parse('2026-12-14T11:50:00Z') }] };
    expect(classifyPost(post('headline', {}, [`${url}?utm=a`]), ctx(records)).rule).toBe('alert-record');
    expect(classifyPost(post('headline', { createdAt: '2026-12-14T15:00:00Z' }, [url]), ctx(records)).kind).toBe('other');
  });

  it('ignores utm_medium on links outside watchboard.dev', () => {
    expect(classifyPost(post('x', {}, ['https://example.com/?utm_medium=alert']), ctx()).kind).toBe('other');
  });

  it('a video with no record nearby is a plain video; a reply to someone else is a reply', () => {
    expect(classifyPost(post('clip', { embed: { $type: 'app.bsky.embed.video' }, createdAt: '2026-11-01T00:00:00Z' }), ctx()).kind).toBe('video');
    const reply = post('thanks!', { reply: { root: { uri: 'at://did:plc:other/app.bsky.feed.post/1' }, parent: { uri: 'at://did:plc:other/app.bsky.feed.post/1' } } });
    expect(classifyFeed([{ post: reply }], ctx())[0].kind).toBe('reply');
  });

  it('rkeyOf reads both at:// URIs and bsky.app URLs', () => {
    expect(rkeyOf(`${DID}3n4lpin36mswr`)).toBe('3n4lpin36mswr');
    expect(rkeyOf('https://bsky.app/profile/watchboard.bsky.social/post/3n4lobpgvdcyk')).toBe('3n4lobpgvdcyk');
  });
});

const cp = (kind: string, createdAt: string, likes = 0, over: Partial<ClassifiedPost> = {}): ClassifiedPost => ({
  uri: `${DID}${kind}${createdAt}`, url: `https://bsky.app/profile/watchboard.bsky.social/post/${kind}`, kind, rule: 'queue',
  createdAt, text: `${kind} post text about something`, langs: ['en'], likes, reposts: 0, replies: 0, quotes: 0, threadPosts: 0, ...over,
});

describe('aggregation', () => {
  const weeks = ['2026-W49', '2026-W50'];

  it('sums interactions per kind and ISO week and divides by posts', () => {
    const rows = aggregateBluesky([
      cp('alert', '2026-12-08T10:00:00Z'), cp('alert', '2026-12-09T10:00:00Z'),
      cp('digest', '2026-12-08T10:00:00Z', 2, { reposts: 1, langs: [] }),
      cp('digest', '2026-12-01T10:00:00Z', 1),
      cp('digest', '2026-11-01T10:00:00Z', 9), // outside the window
    ], weeks);
    expect(rows.find((r) => r.kind === 'alert' && r.week === '2026-W50')).toMatchObject({ posts: 2, interactions: 0, interactionsPerPost: 0, langs: { en: 2 } });
    expect(rows.find((r) => r.kind === 'digest' && r.week === '2026-W50')).toMatchObject({ posts: 1, likes: 2, reposts: 1, interactions: 3, interactionsPerPost: 3, langs: { none: 1 } });
    expect(rows.find((r) => r.kind === 'digest' && r.week === '2026-W49')).toMatchObject({ posts: 1, interactions: 1 });
    expect(rows).toHaveLength(3);
  });

  it('Telegram rows count messages and leave engagement null, never 0', () => {
    const rows = aggregateTelegram([{ kind: 'alert', at: '2026-12-08T01:00:00Z' }, { kind: 'alert', at: '2026-12-10T01:00:00Z' }], weeks);
    expect(rows).toEqual([expect.objectContaining({ channel: 'telegram', kind: 'alert', week: '2026-W50', posts: 2, likes: null, interactions: null, interactionsPerPost: null })]);
  });

  it('UTM clicks stay null without PostHog, and are attached by source and medium with it', () => {
    const rows = aggregateBluesky([cp('digest', '2026-12-08T10:00:00Z')], weeks);
    expect(applyUtm(rows, null, weeks)[0].utmClicks).toBeNull();
    const withClicks = applyUtm(rows, [
      { source: 'bluesky', medium: 'digest', campaign: '2026-12-08', week: '2026-W50', count: 4 },
      { source: 'telegram', medium: 'channel', campaign: 'tracker_update', week: '2026-W50', count: 2 },
      { source: 'x', medium: 'digest', campaign: null, week: '2026-W50', count: 7 },
    ], weeks);
    expect(withClicks.find((r) => r.channel === 'bluesky')!.utmClicks).toBe(4);
    expect(withClicks.find((r) => r.channel === 'telegram')).toMatchObject({ kind: 'tracker_update', posts: 0, utmClicks: 2, likes: null });
    expect(utmTarget({ source: 'telegram', medium: 'channel', campaign: null })).toBeNull();
  });

  it('weekly highlights: no "best" when nothing had an interaction; worst picks the kind with most ties', () => {
    const [w] = weeklyHighlights([cp('digest', '2026-12-08T10:00:00Z'), cp('alert', '2026-12-09T10:00:00Z'), cp('alert', '2026-12-10T10:00:00Z')], ['2026-W50']);
    expect(w.best).toBeNull();
    expect(w.worst).toMatchObject({ kind: 'alert', interactions: 0 });
    expect(w.worstTies).toBe(3);
    const [v] = weeklyHighlights([cp('digest', '2026-12-08T10:00:00Z', 3), cp('alert', '2026-12-09T10:00:00Z')], ['2026-W50']);
    expect(v.best).toMatchObject({ kind: 'digest', interactions: 3 });
    expect(v.worstTies).toBe(1);
  });

  it('the window starts on a Monday four complete weeks back', () => {
    const now = new Date('2026-12-15T05:41:00Z'); // a Tuesday
    expect(mondayOf(now).toISOString().slice(0, 10)).toBe('2026-12-14');
    expect(windowStartOf(now).toISOString().slice(0, 10)).toBe('2026-11-16');
    expect(weeksBetween(windowStartOf(now), now)).toEqual(['2026-W47', '2026-W48', '2026-W49', '2026-W50', '2026-W51']);
  });
});

describe('legacy alert records', () => {
  it('counts "posted directly" entries from before alertedAt existed, and nothing withheld', () => {
    expect(alertSentAt({ scanType: 'light', decision: 'update', reason: 'light-scan posted directly + queued for heavy scan (score 0.9)', timestamp: '2026-11-20T10:00:00Z' })).toBe('2026-11-20T10:00:00Z');
    expect(alertSentAt({ scanType: 'light', decision: 'update', reason: 'anything', timestamp: 't', alertedAt: '2026-12-10T10:00:00Z' })).toBe('2026-12-10T10:00:00Z');
    expect(alertSentAt({ scanType: 'light', decision: 'update', reason: 'light-scan alert withheld: X is tier 4', timestamp: 't' })).toBeNull();
    expect(alertSentAt({ scanType: 'heavy', decision: 'update', alertedAt: 'x' })).toBeNull();
  });
});

const fileOf = (over: Partial<SocialEngagementFile> = {}): SocialEngagementFile => ({
  version: 1, generatedAt: '2026-12-14T05:41:00.000Z', windowStart: '2026-11-16',
  followers: { bluesky: 17, telegram: 6 }, sources: { posthog: 'missing secret POSTHOG_PERSONAL_API_KEY / variable POSTHOG_PROJECT_ID' },
  coverageStart: { 'telegram/tracker_update': '2026-12-08' }, rows: [], highlights: [], notes: [], ...over,
});

describe('merging with the previous file', () => {
  it('replaces the measured weeks, keeps older ones frozen, drops weeks past 26', () => {
    const now = new Date('2026-12-15T05:41:00Z');
    const row = (week: string, posts: number) => ({ ...aggregateTelegram([{ kind: 'alert', at: '2026-12-08T00:00:00Z' }], ['2026-W50'])[0], week, posts });
    const prev = fileOf({ rows: [row('2026-W20', 1), row('2026-W40', 2), row('2026-W50', 3)] });
    const fresh = fileOf({ rows: [row('2026-W50', 5)] });
    const merged = mergeWithPrevious(prev, fresh, now);
    expect(merged.rows.map((r) => [r.week, r.posts])).toEqual([['2026-W40', 2], ['2026-W50', 5]]);
  });
});

describe('weekly summary', () => {
  const now = new Date('2026-12-14T05:41:00Z'); // Monday: summarises W50 vs W49
  const bsky = aggregateBluesky([
    ...Array.from({ length: 21 }, (_, i) => cp('alert', `2026-12-${String(8 + (i % 6)).padStart(2, '0')}T10:00:00Z`)),
    cp('digest', '2026-12-09T10:00:00Z', 1), cp('digest', '2026-12-02T10:00:00Z', 2), cp('digest', '2026-12-03T10:00:00Z', 0),
  ], ['2026-W49', '2026-W50']);
  const tg = aggregateTelegram([
    { kind: 'tracker_update', at: '2026-12-09T10:00:00Z' }, { kind: 'alert', at: '2026-12-09T10:00:00Z' }, { kind: 'alert', at: '2026-12-02T10:00:00Z' },
  ], ['2026-W49', '2026-W50']);
  const posts = [cp('alert', '2026-12-08T10:00:00Z'), cp('digest', '2026-12-09T10:00:00Z', 1)];
  const file = fileOf({ generatedAt: now.toISOString(), rows: [...bsky, ...tg], highlights: weeklyHighlights(posts, ['2026-W50']) });

  it('gives posts and interactions/post per kind against the week before, and the best and worst post', () => {
    const text = buildWeeklySummary(file, now);
    expect(text).toContain('week 2026-W50 (Dec 7–Dec 13) vs 2026-W49');
    expect(text).toContain('• alert: 21 posts, 0 interactions, 0.00/post (none the week before)');
    expect(text).toContain('• digest: 1 post, 1 interaction, 1.00/post (prev 1.00 over 2 posts)');
    expect(text).toContain('Best: digest, 1 interaction — "digest post text about something"');
    expect(text).toContain('Worst: alert, 0 interactions');
    expect(text).toContain('• alert: 1 message (prev 1)');
    // The tracker-update record began on Dec 8: W49 is not recorded, not zero.
    expect(text).toContain('• tracker_update: 1 message (prev not recorded)');
    expect(text).toContain('UTM clicks: not measured');
    expect(text).not.toContain('today\'s collection failed');
  });

  it('says when the data is stale, and drops whole lines (never cuts one) to fit', () => {
    const later = new Date('2026-12-21T05:41:00Z');
    expect(buildWeeklySummary(file, later)).toContain('today\'s collection failed');
    const short = buildWeeklySummary(file, now, 600);
    expect(short.length).toBeLessThanOrEqual(600);
    for (const line of short.split('\n')) expect(buildWeeklySummary(file, now).split('\n')).toContain(line);
  });

  it('notRecorded compares the week end with the record start', () => {
    expect(notRecorded(file, 'telegram', 'tracker_update', '2026-W49', now)).toBe(true);
    expect(notRecorded(file, 'telegram', 'tracker_update', '2026-W50', now)).toBe(false);
    expect(notRecorded(file, 'bluesky', 'alert', '2026-W49', now)).toBe(false);
  });
});

describe('excerpt', () => {
  it('skips label lines and cuts at a word boundary', () => {
    expect(excerpt('⚠️ Unverified automated alert · Reuters · tier 2\nMexican influencer shot on livestream')).toBe('Mexican influencer shot on livestream');
    expect(excerpt('📊 2026-12-14\n\n• Saudi Arabia: Houthi strikes hit Riyadh')).toBe('• Saudi Arabia: Houthi strikes hit Riyadh');
    const e = excerpt('word '.repeat(40), 30);
    expect(e.endsWith('word…')).toBe(true);
    expect(e.length).toBeLessThanOrEqual(31);
  });
});

describe('fetching and writing', () => {
  afterEach(() => vi.unstubAllGlobals());
  const item = (createdAt: string): FeedItem => ({ post: { ...post('x'), record: { createdAt, text: 'x' } } });

  it('follows the cursor until the posts are older than the window', async () => {
    const calls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      calls.push(url);
      const body = calls.length === 1
        ? { feed: [item('2026-12-14T00:00:00Z')], cursor: 'c1' }
        : { feed: [item('2026-11-01T00:00:00Z')], cursor: 'c2' };
      return new Response(JSON.stringify(body), { status: 200 });
    }));
    const items = await fetchAuthorFeed(new Date('2026-11-16T00:00:00Z'));
    expect(items).toHaveLength(2);
    expect(calls).toHaveLength(2);
    expect(calls[1]).toContain('cursor=c1');
    expect(calls[0]).toContain('filter=posts_with_replies');
  });

  it('an empty feed is an error, not "no posts"', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ feed: [] }), { status: 200 })));
    await expect(fetchAuthorFeed(new Date('2026-11-16T00:00:00Z'))).rejects.toThrow(/empty/);
  });

  it('a failed fetch leaves the previous file exactly as it was', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'engagement-'));
    const out = join(dir, 'social-engagement.json');
    const before = JSON.stringify(fileOf(), null, 2) + '\n';
    writeFileSync(out, before);
    const wrote = await collect({ outPath: out, fetchFeed: async () => { throw new Error('HTTP 502'); } });
    expect(wrote).toBe(false);
    expect(readFileSync(out, 'utf8')).toBe(before);
  });
});

describe('the committed file', () => {
  it('parses with the schema', () => {
    const raw = JSON.parse(readFileSync(join(__dirname, '../../public/_metrics/social-engagement.json'), 'utf8'));
    const parsed = SocialEngagementFileSchema.safeParse(raw);
    expect(parsed.success, parsed.success ? '' : JSON.stringify(parsed.error.issues.slice(0, 3))).toBe(true);
  });
});

describe('telegramMembersSource (2026-12-19: "ok" after a failed read)', () => {
  it('is ok only when today\'s read worked; the carried value says it is the last known one', () => {
    expect(telegramMembersSource(6, 'ok')).toBe('ok (audience.json)');
    expect(telegramMembersSource(6, 'error: TypeError: fetch failed')).toBe("last known value; today's read: error: TypeError: fetch failed (audience.json)");
    expect(telegramMembersSource(null, 'error: TypeError: fetch failed')).toMatch(/^not in audience\.json/);
  });
});

describe('video records', () => {
  it('keeps the legacy brief, the new brief, the deep dive and the progress brief apart', () => {
    const dir = mkdtempSync(join(tmpdir(), 'video-records-'));
    const post = (name: string) => writeFileSync(join(dir, name), JSON.stringify({ posted: { bluesky: { url: `https://bsky.app/profile/x/post/${name}`, postedAt: '2026-12-17T03:00:00Z' } } }));
    ['video-post-2026-12-16.json', 'video-post-2026-12-17.json', 'video-post-deepdive-2026-12-18.json', 'video-post-progress-2026-12-17.json', 'video-post-other-2026-12-17.json'].forEach(post);
    const log = join(dir, 'daily-log.json');
    writeFileSync(log, JSON.stringify([{ date: '2026-12-16', cut: 'daily' }, { date: '2026-12-17', format: 'brief' }, { date: '2026-12-18', format: 'deepdive' }]));
    expect(loadVideoRecords(dir, newBriefDays(log)).bluesky.map((b) => b.kind).sort()).toEqual(['video_brief', 'video_daily', 'video_deepdive', 'video_progress']);
    expect(newBriefDays(join(dir, 'none.json')).size).toBe(0);
  });
});

describe('weekly history (charts on /metrics/)', () => {
  const now = new Date('2026-12-22T06:00:00Z');
  const base = { likes: 0, reposts: 0, replies: 0, quotes: 0, interactionsPerPost: 0, langs: {} };
  const rows = [
    { ...base, channel: 'bluesky' as const, kind: 'digest', week: '2026-W50', posts: 5, interactions: 2, utmClicks: 1 },
    { ...base, channel: 'bluesky' as const, kind: 'alert', week: '2026-W50', posts: 3, interactions: 1, utmClicks: 0 },
    { ...base, channel: 'telegram' as const, kind: 'alert', week: '2026-W51', posts: 9, interactions: null, utmClicks: 4 },
  ];
  const known = { blueskyFrom: '2026-W50', telegramFrom: '2026-W51', clicksFrom: '2026-W51' };

  it('sums kinds; an unmeasured week is null, a quiet measured one is 0', () => {
    expect(weekTotals(rows, ['2026-W49', '2026-W50', '2026-W51'], known, now)).toEqual([
      { week: '2026-W50', start: '2026-12-07', bluesky: { posts: 8, interactions: 3, clicks: null }, telegram: null },
      { week: '2026-W51', start: '2026-12-14', bluesky: { posts: 0, interactions: 0, clicks: 0 }, telegram: { posts: 9, clicks: 4 } },
    ]);
  });

  it('keeps archived weeks and archived clicks when PostHog could not be read today', () => {
    const w = (week: string, posts: number, clicks: number | null) => ({ week, start: '2026-12-07', bluesky: { posts, interactions: 0, clicks }, telegram: null });
    expect(mergeHistory([w('2026-W14', 38, null), w('2026-W51', 90, 5)], [w('2026-W51', 100, null)])).toEqual([w('2026-W14', 38, null), w('2026-W51', 100, 5)]);
  });

  it('a 0 archived for a week whose links carried no tag of ours becomes not measured', () => {
    const w = (clicks: number | null) => ({ week: '2026-W46', start: '2026-11-09', bluesky: { posts: 28, interactions: 2, clicks }, telegram: { posts: 40, clicks } });
    expect(mergeHistory([w(0)], [w(null)])).toEqual([w(null)]);
    // Also when this run did not read that week again.
    expect(mergeHistory([w(0)], [])).toEqual([w(null)]);
  });
});
