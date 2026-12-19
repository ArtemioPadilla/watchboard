import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';

const store = vi.hoisted(() => ({
  queues: {} as Record<string, any[]>,
  saves: [] as string[],
  budgetSaves: 0,
  historySaves: 0,
  budget: null as any,
  history: [] as any[],
  budgetAutoSave: [] as boolean[],
}));
// Event marks are read from trackers/; the fixtures link no real event.
vi.mock('./lib/unverified-events-node.js', () => ({ loadUnverifiedEventPaths: () => new Set<string>() }));
vi.mock('./social-types.js', () => ({
  loadConfig: () => ({
    handle: '@watchboard_dev', languages: ['en'], judge: { autoApproveThreshold: 0.85, reviewThreshold: 0.5 },
    apiCosts: { contentCreate: 0.01, mediaCreate: 0.01 },
    x: { maxPerDay: 3, minGapHours: 3, autoTypes: ['digest', 'data_viz', 'contested', 'cross_tracker'], hashtag: null },
  }),
  loadBudget: (opts?: { autoSave?: boolean }) => { store.budgetAutoSave.push(opts?.autoSave ?? true); return store.budget; },
  loadHistory: () => store.history,
  loadQueue: (date: string) => store.queues[date] ?? [],
  saveQueue: (date: string) => { store.saves.push(date); },
  saveBudget: () => { store.budgetSaves++; },
  saveHistory: () => { store.historySaves++; },
}));
import { postToX, remainingRunsToday } from './post-social-queue';
import { shortDisclosureLabel } from '../src/lib/ai-disclosure';

const NOW = new Date('2026-12-15T13:13:00Z');

const entry = (id: string, over: Record<string, unknown> = {}) => ({
  id, type: 'digest', voice: 'analyst', tracker: 'gaza-war', lang: 'en', text: `Ceasefire talks resumed in Cairo (${id}).`, hashtags: ['#Gaza', '#Watchboard'],
  link: 'https://watchboard.dev/gaza-war/', image: 'https://img.example/x.jpg', memegenUrl: null, publishAt: '2026-12-15T13:00:00Z',
  status: 'auto_approved', estimatedCost: 0.02, judge: { score: 1, verdict: 'PUBLISH', comment: '', factChecks: [], method: 'rules' },
  threadTweets: null, tweetId: null, postedAt: null,
  ...over,
});

function client() {
  const tweets: any[] = [];
  return {
    tweets,
    api: {
      v2: { tweet: async (p: any) => { tweets.push(p); return { data: { id: String(1000 + tweets.length) } }; } },
    },
  };
}

const MID = () => ({ activity: 50, meanTier: 2 });
const run = (c: ReturnType<typeof client>, over: Record<string, unknown> = {}) =>
  postToX(false, { getClient: () => c.api, sleep: async () => {}, now: () => NOW, postingEnabled: true, mode: 'off', signals: MID, ...over });
const rules = (c: ReturnType<typeof client>, over: Record<string, unknown> = {}) => run(c, { mode: 'rules', ...over });

describe('postToX', () => {
  beforeEach(() => {
    store.queues = {};
    store.saves = [];
    store.history = [];
    store.budgetSaves = 0;
    store.historySaves = 0;
    store.budgetAutoSave = [];
    store.budget = { monthlyTarget: 1, currentMonth: '2026-12', spent: 0, tweetsPosted: 0, remaining: 1, ledger: 2, bluesky: { posts: 7 } };
  });

  it('switch off (X_POSTING_ENABLED not true): reads, posts and writes nothing', async () => {
    store.queues['2026-12-15'] = [entry('a', { status: 'approved', approval: 'manual' })];
    const c = client();
    await run(c, { postingEnabled: false, mode: 'rules' });
    expect(c.tweets).toHaveLength(0);
    expect(store.saves).toHaveLength(0);
    expect(store.budgetAutoSave).toHaveLength(0);
  });

  it('X_AUTO_MODE off: a judge-approved entry is not posted; a human-approved one is', async () => {
    store.queues['2026-12-15'] = [entry('a')];
    const c = client();
    await run(c);
    expect(c.tweets).toHaveLength(0);
    store.queues['2026-12-15'] = [entry('h', { status: 'approved', approval: 'manual' })];
    await run(c);
    expect(c.tweets).toHaveLength(1);
    expect(store.queues['2026-12-15'][0].postedTo.x.id).toBe('1001');
  });

  // C-08: the 22:00 run that never started used to lose the entry at midnight.
  it('posts yesterday\'s human-approved entry whose slot was skipped, and saves that file', async () => {
    store.queues['2026-12-14'] = [entry('y', { status: 'approved', publishAt: '2026-12-14T22:00:00Z' })];
    const c = client();
    await run(c);
    expect(c.tweets).toHaveLength(1);
    expect(store.queues['2026-12-14'][0].postedTo.x.id).toBe('1001');
    expect(store.saves).toContain('2026-12-14');
  });

  it('rules mode: posts one text-only post, no hashtags, the AI label, link with utm_source=x', async () => {
    store.queues['2026-12-15'] = [entry('a'), entry('b', { tracker: 'sudan-conflict' })];
    const c = client();
    await rules(c);
    expect(c.tweets).toHaveLength(1);
    const p = c.tweets[0];
    expect(p.media).toBeUndefined();
    expect(p.reply).toBeUndefined();
    expect(p.text).not.toMatch(/#\w/);
    const [body, link] = p.text.split('\n\n');
    expect(body.split('\n')[1]).toBe(shortDisclosureLabel());
    expect(new URL(link).searchParams.get('utm_source')).toBe('x');
  });

  it('links the event page when the entry has one, as the last line, with no media upload even when the entry has an image', async () => {
    const eventLink = 'https://watchboard.dev/gaza-war/events/2026-12-14-cairo-talks/';
    store.queues['2026-12-15'] = [entry('a', { link: eventLink, image: 'https://img.example/card.jpg' })];
    const c = client();
    const upload = vi.fn();
    await rules(c, { getClient: () => ({ ...c.api, v1: { uploadMedia: upload } }) });
    expect(upload).not.toHaveBeenCalled();
    expect(c.tweets[0].media).toBeUndefined();
    const last = c.tweets[0].text.split('\n').at(-1)!;
    const url = new URL(last);
    expect(`${url.origin}${url.pathname}`).toBe(eventLink);
    expect(url.searchParams.get('utm_source')).toBe('x');
    expect(store.history[0].cost).toBe(0.01);
  });

  it('rules mode: never posts breaking, Spanish or a BREAKING-style text', async () => {
    store.queues['2026-12-15'] = [
      entry('a', { type: 'breaking' }),
      entry('b', { lang: 'es', tracker: 'mexico' }),
      entry('c', { text: 'BREAKING: talks collapse.', tracker: 'iran' }),
    ];
    const c = client();
    await rules(c);
    expect(c.tweets).toHaveLength(0);
  });

  it('charges $0.01 as today, records platform x with today\'s date even for yesterday\'s file', async () => {
    store.queues['2026-12-14'] = [entry('y', { publishAt: '2026-12-14T22:00:00Z' })];
    const c = client();
    await rules(c);
    expect(store.budget).toMatchObject({ spent: 0.01, remaining: 0.99, tweetsPosted: 1, bluesky: { posts: 7 } });
    expect(store.history[0]).toMatchObject({ platform: 'x', tweetId: '1001', date: '2026-12-15', cost: 0.01, publishedAt: NOW.toISOString() });
  });

  it('one post per run, then 3 h apart, at most 3 a day', async () => {
    store.queues['2026-12-15'] = ['a', 'b', 'c', 'd', 'e'].map((id, i) => entry(id, { tracker: `t-${id}`, publishAt: `2026-12-15T0${i + 1}:00:00Z` }));
    const c = client();
    const at = (h: string) => () => new Date(`2026-12-15T${h}:13:00Z`);
    for (const h of ['08', '09', '10', '11', '14', '17', '20', '23']) await rules(c, { now: at(h) });
    expect(c.tweets).toHaveLength(3);
    expect(store.history.map((r: any) => r.publishedAt.slice(11, 16))).toEqual(['08:13', '11:13', '14:13']);
  });

  it('never re-posts the same text X posted in the last 30 days', async () => {
    store.history = [{ tweetId: '9', date: '2026-12-01', tracker: 'other', type: 'digest', voice: 'analyst', lang: 'en', text: 'Ceasefire talks resumed in Cairo (a).', cost: 0.01, utmClicks: 0, publishedAt: '2026-12-01T10:00:00Z', platform: 'x' }];
    store.queues['2026-12-15'] = [entry('a')];
    const c = client();
    await rules(c);
    expect(c.tweets).toHaveLength(0);
  });

  it('posts nothing when the X budget is exhausted', async () => {
    store.budget = { ...store.budget, spent: 1, remaining: 0 };
    store.queues['2026-12-15'] = [entry('a', { status: 'approved' })];
    const c = client();
    await run(c);
    expect(c.tweets).toHaveLength(0);
  });

  it('a permanent X error closes the entry for X only, so Bluesky can still post it', async () => {
    store.queues['2026-12-15'] = [entry('a')];
    const api = { v2: { tweet: async () => { throw Object.assign(new Error('dup'), { code: 403, data: { detail: 'You are not allowed to create a Tweet with duplicate content.' } }); } } };
    await rules(client(), { getClient: () => api });
    const e = store.queues['2026-12-15'][0];
    expect(e.status).toBe('auto_approved');
    expect(e.droppedOn.x).toMatch(/permanent/);
  });
});

describe('dry run', () => {
  const env = { ...process.env };
  beforeEach(() => {
    store.queues = {};
    store.saves = [];
    store.history = [];
    store.budgetSaves = 0;
    store.historySaves = 0;
    store.budgetAutoSave = [];
    store.budget = { monthlyTarget: 1, currentMonth: '2026-12', spent: 0, tweetsPosted: 0, remaining: 1, ledger: 2 };
  });
  afterEach(() => { process.env = { ...env }; });

  it('prints what X would post over the rest of the day and why others are skipped; writes nothing, builds no client', async () => {
    store.queues['2026-12-15'] = [
      entry('a', { tracker: 'gaza-war', publishAt: '2026-12-15T09:00:00Z' }),
      entry('b', { tracker: 'sudan-conflict', publishAt: '2026-12-15T15:00:00Z' }),
      entry('c', { type: 'breaking', tracker: 'ukraine-war', link: 'https://watchboard.dev/ukraine-war/events/2026-12-15-strike/' }),
    ];
    const lines: string[] = [];
    const getClient = vi.fn();
    await postToX(true, { now: () => NOW, mode: 'rules', signals: MID, log: (l) => lines.push(l), getClient });
    const out = lines.join('\n');
    expect(out).toMatch(/Would post 2 today/);
    expect(out).toMatch(/run 13:13 UTC — digest gaza-war/);
    expect(out).toMatch(/run 16:13 UTC — digest sudan-conflict/);
    expect(out).toMatch(/\[skip\] breaking ukraine-war.*never posted on X/);
    expect(getClient).not.toHaveBeenCalled();
    expect(store.saves).toHaveLength(0);
    expect(store.budgetSaves + store.historySaves).toBe(0);
    expect(store.budgetAutoSave).toEqual([false]);
    expect(store.queues['2026-12-15'][0].postedTo).toBeUndefined();
    expect(store.budget.spent).toBe(0);
  });

  it('remaining runs follow the hourly schedule (07:13–23:13 UTC)', () => {
    expect(remainingRunsToday(new Date('2026-12-15T21:20:00Z')).map((d) => d.toISOString().slice(11, 16))).toEqual(['22:13', '23:13']);
  });
});

describe('never alerts', () => {
  it('the X poster reads only the social queue, never the light scan\'s alerts or hourly state', () => {
    const src = readFileSync(new URL('./post-social-queue.ts', import.meta.url), 'utf8') + readFileSync(new URL('./lib/x-rules.ts', import.meta.url), 'utf8');
    expect(src).not.toMatch(/_hourly|alerts\.json|pending-candidates|triage-log/);
  });
});
