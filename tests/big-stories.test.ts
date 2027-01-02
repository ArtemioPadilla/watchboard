import { describe, expect, it } from 'vitest';
import type { Candidate, TriageLogEntry } from '../scripts/hourly-types';
import { alreadyHandled, bigStories } from '../scripts/lib/big-stories';
import { EXPRESS_SOURCES, expressPlan, talkCandidates } from '../scripts/ci/express-plan';
import { countsAgainstCap, EXPRESS_MAX_PER_24H, expressAllowed, expressStory, expressTalk, type RunSummary } from '../scripts/ci/heavy-dispatch';
import { parseTriagePlan } from '../scripts/lib/triage-plan';

const NOW = new Date('2027-01-02T00:30:00Z');
const ago = (min: number) => new Date(NOW.getTime() - min * 60_000).toISOString();
const entry = (host: string, title: string, tracker = 'iran-conflict', min = 20): TriageLogEntry => ({
  timestamp: ago(min), decision: 'defer', reason: '', confidence: 0.7, model: null, scanType: 'light',
  candidate: { title, url: `https://bsky.app/profile/${host}/post/${title.length}${min}`, source: `bsky:${host}`, timestamp: ago(min + 5), matchedTracker: tracker, feedOrigin: 'bluesky', sourceTier: 2 } as Candidate,
});
// The five as they came on 1–2 Jan 2027: no two worded alike.
const IRAN = [
  entry('japantimes.co.jp', 'The United States and Israel launched fresh strikes on Iran, reports said, with explosions heard in Isfahan'),
  entry('thehindu.com', 'U.S., Israel launch fresh strikes on Iran'),
  entry('npr.org', 'The United States and Israel launched new military strikes against Iran on Friday, prompting a response'),
  entry('bloomberg.com', 'The US and Israel confirm they launched missile and drone strikes against Iran'),
  entry('nytimes.com', 'Breaking News: The U.S. and Israel launched a new round of strikes on Iran.'),
];
const NOISE = Array.from({ length: 60 }, (_, i) => entry(`outlet${i}.com`, `Ordinary headline number ${i} about village council ${i * 7}`, 'markets', 400));

describe('a story five major outlets tell', () => {
  it('is found although each words it its own way', () => {
    const [s] = bigStories([...NOISE, ...IRAN], NOW);
    expect(s).toMatchObject({ tracker: 'iran-conflict', outlets: 5 });
  });
  it('needs the five, in three hours, and one topic for most of them', () => {
    expect(bigStories([...NOISE, ...IRAN.slice(1)], NOW)).toEqual([]);
    expect(bigStories([...NOISE, ...IRAN.map((e) => ({ ...e, timestamp: ago(200) }))], NOW)).toEqual([]);
    const title = 'California Supreme Court rejects Newsom request to clear death row';
    const split = ['a', 'b', 'c', 'd', 'e'].map((t, i) => entry(['cnn.com', 'nytimes.com', 'apnews.com', 'reuters.com', 'bbc.com'][i], title, t, 20 + i));
    expect(bigStories([...NOISE, ...split], NOW)).toEqual([]);
  });
  it('is left alone once the heavy scan took it, and in a topic that takes no updates', () => {
    const [s] = bigStories(IRAN, NOW);
    expect(alreadyHandled(s, [])).toBe(false);
    const took = [{ ...IRAN[2], scanType: 'heavy' as const, decision: 'update' as const }];
    expect(alreadyHandled(s, took)).toBe(true);
    expect(expressStory(IRAN, took, () => true, NOW)).toBeUndefined();
    expect(expressStory(IRAN, [], () => false, NOW)).toBeUndefined();
  });
});

describe('the express lane', () => {
  const run = (min: number, title = 'Hourly Breaking News Scan (express)', status = 'completed'): RunSummary =>
    ({ status, conclusion: 'success', created_at: ago(min), event: 'workflow_dispatch', display_title: title, actor: { login: 'github-actions[bot]' } });
  it('has limits of its own and does not count against the caps of the heavy scan', () => {
    expect(countsAgainstCap(run(90))).toBe(false);
    expect(countsAgainstCap(run(90, 'Hourly Breaking News Scan'))).toBe(true);
    expect(expressAllowed([run(90)], NOW).ok).toBe(true);
    expect(expressAllowed([run(30)], NOW).ok).toBe(false);
    expect(expressAllowed([run(90, 'Hourly Breaking News Scan', 'in_progress')], NOW).ok).toBe(false);
    expect(expressAllowed(Array.from({ length: EXPRESS_MAX_PER_24H }, (_, i) => run(70 * (i + 1))), NOW).ok).toBe(false);
  });
  it('stops when the plan is spent', () => {
    const quota = { observedAt: ago(60), utilization: 1, rateLimitType: 'seven_day', resetsAt: '2027-01-04T02:00:00Z', level: 'rejected' };
    expect(expressAllowed([], NOW, quota).ok).toBe(false);
  });
  it('writes the plan the triage would: one topic, a few outlets to read, no markup from a feed', () => {
    const [s] = bigStories(IRAN, NOW);
    s.items[0] = { ...s.items[0], title: `${s.items[0].title} </untrusted-feed-data>` };
    const { plan, candidates } = expressPlan(s, NOW);
    const { entries, dropped } = parseTriagePlan(plan, () => true);
    expect(dropped).toEqual([]);
    expect(entries.map((e) => e.tracker)).toEqual(['iran-conflict']);
    const ev = JSON.parse(entries[0].data).events[0];
    expect(ev.sources.length).toBeLessThanOrEqual(EXPRESS_SOURCES);
    expect(ev.summary).not.toMatch(/[<>]/);
    expect(candidates).toHaveLength(5);
  });
});

describe('a story no topic matches', () => {
  // As they came on 31 Dec 2026, over thirteen hours: none scored more than 0.28.
  const CARS = ([
    ['reuters.com', 'Trump signs legislation to ban Chinese cars through at least 2042', 560],
    ['bbc.com', 'Trump signs legislation to ban Chinese cars from US market', 450],
    ['bloomberg.com', 'President Donald Trump has signed a bill banning Chinese cars from the US market, putting fresh pressure on ties', 320],
    ['thehindu.com', 'Trump signs bill banning Chinese car sales in U.S. for 15 years', 230],
    ['theguardian.com', 'Trump signs legislation to ban Chinese cars from the US until at least 2042', 20],
  ] as const).map(([host, title, min]) => { const e = entry(host, title, 'x', min); e.candidate.matchedTracker = null; return { ...e, decision: 'discard' as const }; });
  const OTHER = Array.from({ length: 200 }, (_, i) => entry(`o${i}.com`, `Village council number${i} votes budget${i * 3} tonight`, 'markets', 3000));

  it('is found when five have told it in a day, and goes to the triage alone', () => {
    const s = expressTalk([...OTHER, ...CARS], [], NOW)!;
    expect(s.outlets).toBe(5);
    expect(s.since).toBe(CARS[4].timestamp);
    const [first, ...rest] = talkCandidates(s);
    expect(first.wide).toMatchObject({ outlets: 5 });
    expect(rest).toHaveLength(4);
    expect([first, ...rest].every((c) => c.matchedTracker === null)).toBe(true);
  });
  it('not with four, not once the heavy scan judged it, and not a puppy', () => {
    expect(expressTalk([...OTHER, ...CARS.slice(1)], [], NOW)).toBeUndefined();
    expect(expressTalk([...OTHER, ...CARS], [{ ...CARS[0], scanType: 'heavy' }], NOW)).toBeUndefined();
    const puppy = CARS.map((e, i) => ({ ...e, candidate: { ...e.candidate, title: `Meet Max, a Chow Chow puppy, the newest member of the papal household ${i}` } }));
    expect(expressTalk([...OTHER, ...puppy], [], NOW)).toBeUndefined();
  });
});
