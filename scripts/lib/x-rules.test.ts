import { describe, it, expect } from 'vitest';
import {
  composeX, threadTail, xRuleProblem, rankX, planX, xRulesFrom, xModeFrom, xWeight, exactDuplicate, nearDuplicate,
  DEFAULT_X_RULES, type PlanContext, type RuleContext, type XSignals,
} from './x-rules';
import type { TrackedEntry, DueItem, QueueFile } from './social-due';
import type { HistoryEntry } from '../social-types';
import { X_MAX_CHARS } from './social-disclosure';
import { shortDisclosureLabel, shortDisclosureLine } from '../../src/lib/ai-disclosure';

const NOW = new Date('2026-12-15T13:13:00Z');
const LINK = 'https://watchboard.dev/gaza-war/?utm_source=x&utm_medium=digest&utm_campaign=2026-12-15';

function entry(id: string, over: Partial<TrackedEntry> = {}): TrackedEntry {
  return {
    id, type: 'digest', voice: 'analyst', tracker: 'gaza-war', lang: 'en',
    text: `Ceasefire talks resumed in Cairo on day ${id.length + 400}.`,
    hashtags: ['#Gaza', '#Watchboard'], link: 'https://watchboard.dev/gaza-war/', image: null, memegenUrl: null,
    publishAt: '2026-12-15T13:00:00Z', status: 'auto_approved', estimatedCost: 0.01,
    judge: { score: 1, verdict: 'PUBLISH', comment: '', factChecks: [], method: 'rules' },
    threadTweets: null, tweetId: null, postedAt: null,
    ...over,
  };
}

const xPost = (over: Partial<HistoryEntry>): HistoryEntry => ({
  tweetId: '1', date: '2026-12-14', tracker: 'iran-conflict', type: 'digest', voice: 'analyst', lang: 'en',
  text: 'Old post', cost: 0.01, utmClicks: 0, publishedAt: '2026-12-14T10:00:00Z', platform: 'x', ...over,
});

const ruleCtx = (over: Partial<RuleContext> = {}): RuleContext => ({
  now: NOW, xHist: [], rules: DEFAULT_X_RULES, autoApproveThreshold: 0.85, today: [], ...over,
});

const MID: XSignals = { activity: 50, meanTier: 2 };

function ctx(files: QueueFile[], over: Partial<PlanContext> = {}): PlanContext {
  return {
    now: NOW, files, history: [], budget: { remaining: 1 }, rules: DEFAULT_X_RULES, autoApproveThreshold: 0.85,
    signals: () => MID, linkFor: () => LINK, ...over,
  };
}

const items = (file: QueueFile): DueItem[] => file.entries.map((entry) => ({ file, entry }));

describe('X eligibility by type and content (xRuleProblem)', () => {
  it('takes digest, data_viz, contested and cross_tracker the judge passed', () => {
    for (const type of ['digest', 'data_viz', 'contested', 'cross_tracker'] as const) {
      expect(xRuleProblem(entry('a', { type, approval: type === 'digest' ? undefined : 'rules' }), ruleCtx()), type).toBeNull();
    }
  });

  it('never takes breaking, threads, stale_data or escalation', () => {
    expect(xRuleProblem(entry('a', { type: 'breaking' }), ruleCtx())).toMatch(/breaking is never posted on X/);
    expect(xRuleProblem(entry('a', { type: 'thread', threadTweets: ['a', 'b'] }), ruleCtx())).toMatch(/not posted on X/);
    expect(xRuleProblem(entry('a', { type: 'stale_data', approval: 'rules' }), ruleCtx())).toMatch(/not posted on X/);
    expect(xRuleProblem(entry('a', { type: 'escalation', approval: 'rules' }), ruleCtx())).toMatch(/not posted on X/);
  });

  it('refuses pipeline wording a judge before #656 approved', () => {
    expect(xRuleProblem(entry('a', { text: 'About 30,000 people fled, according to the event logged on Dec 18.' }), ruleCtx())).toMatch(/^pipeline wording/);
  });

  it('refuses a link to an event marked unverified, even when the text says so', () => {
    const link = 'https://watchboard.dev/gaza-war/events/2026-12-15-strike/';
    const unverifiedEvents = new Set(['/gaza-war/events/2026-12-15-strike/']);
    expect(xRuleProblem(entry('a', { link, text: 'Unverified: a strike.' }), ruleCtx({ unverifiedEvents }))).toMatch(/marked unverified/);
    expect(xRuleProblem(entry('a', { link }), ruleCtx())).toBeNull();
  });

  it('config cannot let breaking or thread back in', () => {
    const rules = xRulesFrom({ x: { autoTypes: ['digest', 'breaking', 'thread'] } });
    expect(rules.autoTypes).toEqual(['digest']);
    expect(xRuleProblem(entry('a', { type: 'breaking' }), ruleCtx({ rules }))).toMatch(/never/);
  });

  it('English only, judged PUBLISH by the rules judge above the threshold', () => {
    expect(xRuleProblem(entry('a', { lang: 'es' }), ruleCtx())).toBe('X is English only');
    expect(xRuleProblem(entry('a', { judge: { score: 1, verdict: 'PUBLISH', comment: '', factChecks: [] } }), ruleCtx())).toMatch(/rules judge/);
    expect(xRuleProblem(entry('a', { judge: { score: 1, verdict: 'REVIEW', comment: '', factChecks: [], method: 'rules' } }), ruleCtx())).toMatch(/REVIEW/);
    expect(xRuleProblem(entry('a', { judge: { score: 0.5, verdict: 'PUBLISH', comment: '', factChecks: [], method: 'rules' } }), ruleCtx())).toMatch(/below 0.85/);
  });

  it('no mentions, no BREAKING-style opener, no hashtags in the text', () => {
    expect(xRuleProblem(entry('a', { text: 'Talks resumed, @UN says.' }), ruleCtx())).toMatch(/mentions/);
    expect(xRuleProblem(entry('a', { text: 'BREAKING: talks resumed.' }), ruleCtx())).toMatch(/BREAKING/);
    expect(xRuleProblem(entry('a', { text: 'Talks resumed. #Gaza' }), ruleCtx())).toMatch(/hashtags/);
    expect(xRuleProblem(entry('a', { text: 'Write to press@watchboard.dev for data.' }), ruleCtx())).toBeNull();
  });

  it('one X post per tracker per day, one contested a day', () => {
    expect(xRuleProblem(entry('a'), ruleCtx({ today: [{ tracker: 'gaza-war', type: 'digest' }] }))).toMatch(/already had an X post today/);
    expect(xRuleProblem(entry('a', { type: 'contested', tracker: 'sudan' }), ruleCtx({ today: [{ tracker: 'gaza-war', type: 'contested' }] }))).toMatch(/contested/);
  });
});

describe('duplicate guard', () => {
  it('never the same text twice in 30 days, whatever the case, links or label', () => {
    const hist = [xPost({ text: 'Ceasefire talks resumed in Cairo.', publishedAt: '2026-11-20T10:00:00Z' })];
    expect(exactDuplicate(`ceasefire talks resumed in Cairo!\n${shortDisclosureLine()}\n\n${LINK}`, hist, NOW, DEFAULT_X_RULES)).toMatch(/2026-11-20/);
    const old = [xPost({ text: 'Ceasefire talks resumed in Cairo.', publishedAt: '2026-11-10T10:00:00Z' })];
    expect(exactDuplicate('Ceasefire talks resumed in Cairo.', old, NOW, DEFAULT_X_RULES)).toBeNull();
  });

  it('only X posts count: the same text on Bluesky does not block X', () => {
    const e = entry('a', { text: 'Ceasefire talks resumed in Cairo.' });
    const hist = [xPost({ text: e.text, platform: 'bluesky', tweetId: 'at://x' })];
    expect(planX(items({ date: '2026-12-15', entries: [e] }), ctx([], { history: hist }))[0].verdict).toBe('post');
  });

  it('no near-duplicate of the same tracker in 7 days; another tracker is fine', () => {
    const prev = xPost({ tracker: 'gaza-war', text: 'Ceasefire talks resumed in Cairo with Egyptian and Qatari mediators present.', publishedAt: '2026-12-12T10:00:00Z' });
    const e = entry('a', { text: 'Ceasefire talks resumed in Cairo with Qatari and Egyptian mediators.' });
    expect(nearDuplicate(e, [prev], NOW, DEFAULT_X_RULES)).toMatch(/near-duplicate.*2026-12-12/);
    expect(nearDuplicate(e, [{ ...prev, tracker: 'sudan' }], NOW, DEFAULT_X_RULES)).toBeNull();
    expect(nearDuplicate(e, [{ ...prev, publishedAt: '2026-12-01T10:00:00Z' }], NOW, DEFAULT_X_RULES)).toBeNull();
  });

  it('a count lower than one X already posted, unexplained, is refused', () => {
    const prev = xPost({ tracker: 'gaza-war', text: 'Gaza health ministry reports 70,100 deaths.', publishedAt: '2026-12-13T10:00:00Z' });
    expect(nearDuplicate(entry('a', { text: 'The toll stands at 69,800 deaths, per the ministry.' }), [prev], NOW, DEFAULT_X_RULES)).toMatch(/lower than/);
  });
});

describe('the X label has no link (2026-12-17: every card was the methodology page)', () => {
  it('composeX and threadTail carry "AI-generated summary" and exactly one URL, the event link', () => {
    const composed = composeX({ body: 'Talks resumed.', link: LINK });
    if (!('text' in composed)) throw new Error(composed.problem);
    for (const t of [composed.text, threadTail('Last part.', LINK)]) {
      expect(t).toContain('AI-generated summary');
      expect(t).not.toMatch(/watchboard\.dev\/methodology/);
      expect(t.match(/https?:\/\/\S+|watchboard\.dev\/\S*/g)).toEqual([LINK]);
    }
  });
});

describe('composeX: text only, ≤ 280, never a cut sentence', () => {
  it('body, AI label, link; no hashtag by default', () => {
    const c = composeX({ body: 'Talks resumed.', link: LINK, lang: 'en' });
    expect(c).toEqual({ text: `Talks resumed.\n${shortDisclosureLabel()}\n\n${LINK}`, labelled: true, trimmed: false });
  });

  it('the link counts 23 whatever its length', () => {
    const body = 'A'.repeat(X_MAX_CHARS - 25);
    const c = composeX({ body, link: `${LINK}&x=${'y'.repeat(200)}` });
    expect('text' in c && xWeight(c.text)).toBe(X_MAX_CHARS);
  });

  it('drops whole sentences from the end and keeps the label; refuses when the first sentence alone is too long', () => {
    const s1 = 'First sentence states the main finding about the ceasefire talks in Cairo today.';
    const body = `${s1} ${'Second sentence adds a lot more detail. '.repeat(6).trim()}`;
    const c = composeX({ body, link: LINK, lang: 'en' });
    expect('text' in c).toBe(true);
    if ('text' in c) {
      expect(c.trimmed).toBe(true);
      expect(c.text.startsWith(s1)).toBe(true);
      expect(xWeight(c.text)).toBeLessThanOrEqual(X_MAX_CHARS);
      expect(c.text.split('\n')[0]).toMatch(/\.$/);
      expect(c.text).not.toContain('…');
    }
    expect(composeX({ body: 'word '.repeat(80), link: LINK })).toHaveProperty('problem');
  });

  it('counts emoji as two (X does)', () => {
    expect(xWeight('🔥')).toBe(2);
    expect(xWeight('abc')).toBe(3);
  });

  it('carries the one configured hashtag, and the link stays last so X renders its card', () => {
    const c = composeX({ body: 'Talks resumed.', link: LINK, hashtag: '#Watchboard' });
    expect('text' in c && c.text.endsWith(`#Watchboard\n\n${LINK}`)).toBe(true);
  });

  it('a human-approved thread ends with the link too, label before it when it fits', () => {
    expect(threadTail('Last part.', LINK)).toBe(`Last part.\n${shortDisclosureLabel()}\n\n${LINK}`);
    const long = 'w'.repeat(X_MAX_CHARS - 30);
    expect(threadTail(long, LINK)).toBe(`${long}\n\n${LINK}`);
  });
});

describe('ranking', () => {
  it('better sources and more activity rank higher; stale slots lower', () => {
    const e = entry('a');
    expect(rankX(e, { activity: 80, meanTier: 1.5 }, NOW)).toBeGreaterThan(rankX(e, { activity: 20, meanTier: 3 }, NOW));
    expect(rankX(e, MID, NOW)).toBeGreaterThan(rankX({ ...e, publishAt: '2026-12-14T15:00:00Z' }, MID, NOW));
  });
});

describe('planX: daily cap, spacing, best-first, budget', () => {
  const file = (entries: TrackedEntry[]): QueueFile => ({ date: '2026-12-15', entries });

  it('posts the best-ranked eligible entry, not the first in the file, and only one per run', () => {
    const f = file([
      entry('weak', { tracker: 'bts', publishAt: '2026-12-15T08:00:00Z' }),
      entry('strong', { tracker: 'sudan-conflict', publishAt: '2026-12-15T12:00:00Z' }),
      entry('brk', { type: 'breaking', tracker: 'ukraine-war' }),
    ]);
    const signals = (t: string): XSignals => (t === 'sudan-conflict' ? { activity: 90, meanTier: 1.5 } : { activity: 10, meanTier: 3.5 });
    const plan = planX(items(f), ctx([f], { signals }));
    expect(plan.filter((d) => d.verdict === 'post').map((d) => d.item.entry.id)).toEqual(['strong']);
    expect(plan.find((d) => d.item.entry.id === 'weak')!.verdict).toBe('wait');
    expect(plan.find((d) => d.item.entry.id === 'brk')!.verdict).toBe('skip');
  });

  it('waits 3 h after the last X post', () => {
    const f = file([entry('a')]);
    const hist = [xPost({ publishedAt: '2026-12-15T11:00:00Z' })];
    const plan = planX(items(f), ctx([f], { history: hist }));
    expect(plan[0]).toMatchObject({ verdict: 'wait' });
    expect(plan[0].reason).toMatch(/no earlier than 14:00 UTC/);
    expect(planX(items(f), ctx([f], { history: hist, now: new Date('2026-12-15T14:01:00Z') }))[0].verdict).toBe('post');
  });

  it('stops at 3 X posts per UTC day, and the count restarts at midnight', () => {
    const f = file([entry('a')]);
    const hist = ['01', '04', '07'].map((h, i) => xPost({ tweetId: String(i), tracker: `t${i}`, publishedAt: `2026-12-15T${h}:00:00Z` }));
    const plan = planX(items(f), ctx([f], { history: hist }));
    expect(plan[0].verdict).toBe('wait');
    expect(plan[0].reason).toMatch(/daily cap reached \(3 of 3/);
    const yesterday = hist.map((h) => ({ ...h, publishedAt: h.publishedAt.replace('12-15', '12-14') }));
    expect(planX(items(f), ctx([f], { history: yesterday }))[0].verdict).toBe('post');
  });

  it('counts a queue post missing from history (a failed save) toward the cap', () => {
    const posted = ['01', '04', '07'].map((h, i) => entry(`p${i}`, { tracker: `t${i}`, status: 'posted', postedTo: { x: { id: `x${i}`, at: `2026-12-15T${h}:00:00Z` } } }));
    const f = file([...posted, entry('a')]);
    expect(planX([{ file: f, entry: f.entries[3] }], ctx([f]))[0].reason).toMatch(/daily cap/);
  });

  it('never spends past what budget.json has left', () => {
    const f = file([entry('a')]);
    const plan = planX(items(f), ctx([f], { budget: { remaining: 0.005 } }));
    expect(plan[0].verdict).toBe('skip');
    expect(plan[0].reason).toMatch(/X budget/);
    expect(planX(items(f), ctx([f], { budget: { remaining: 0.01 } }))[0].verdict).toBe('post');
  });

  it('a human approval goes first and skips the type rules, but not pace or duplicates', () => {
    const human = entry('h', { type: 'breaking', status: 'approved', approval: 'manual', tracker: 'ukraine-war', publishAt: '2026-12-15T09:00:00Z' });
    const auto = entry('a', { tracker: 'sudan-conflict' });
    const f = file([auto, human]);
    const plan = planX(items(f), ctx([f]));
    expect(plan.find((d) => d.verdict === 'post')!.item.entry.id).toBe('h');
    const dup = [xPost({ text: human.text, publishedAt: '2026-12-10T10:00:00Z' })];
    expect(planX([{ file: f, entry: human }], ctx([f], { history: dup }))[0].verdict).toBe('skip');
    expect(planX([{ file: f, entry: human }], ctx([f], { history: [xPost({ publishedAt: '2026-12-15T12:00:00Z' })] }))[0].verdict).toBe('wait');
  });
});

describe('the switch', () => {
  it('X_AUTO_MODE=rules is the only way on; X_ALLOW_AUTO_APPROVED is retired', () => {
    expect(xModeFrom({}).mode).toBe('off');
    expect(xModeFrom({ X_AUTO_MODE: 'off' })).toEqual({ mode: 'off', warnings: [] });
    expect(xModeFrom({ X_AUTO_MODE: 'rules' })).toEqual({ mode: 'rules', warnings: [] });
    expect(xModeFrom({ X_AUTO_MODE: 'true' }).mode).toBe('off');
    expect(xModeFrom({ X_AUTO_MODE: 'true' }).warnings[0]).toMatch(/not a mode/);
    const legacy = xModeFrom({ X_ALLOW_AUTO_APPROVED: 'true' });
    expect(legacy.mode).toBe('off');
    expect(legacy.warnings[0]).toMatch(/retired/);
  });
});
