import { describe, expect, it } from 'vitest';
import { allPairs, candidatePairs, cluster, commonWords, confirmRule, estimatedCoverage, happeningId, MAX_EVENTS_PER_ARTICLE, mutualRelatedPairs, oneFactByTitle, parseReadPairs, titleOnlyPairs, type HpEvent } from './happenings';
import { titleOverlap } from '../../lib/self-review';
import { loadReadPairs } from '../build-happenings';

const ev = (tracker: string, id: string, date: string, title: string, urls: string[], extra: Partial<HpEvent> = {}): HpEvent => ({
  tracker, id, date, title, sources: urls.map((url) => ({ url, tier: 2 })), ...extra,
});
const A = 'https://www.npr.org/2026/05/02/iran-14-point-proposal-pakistan-us';
const B = 'https://apnews.com/article/kyiv-drone-strike-children-killed-0123456789';

describe('candidatePairs', () => {
  it('pairs events of different trackers that cite one article within two days', () => {
    const evs = [
      ev('iran', 'a', '2026-05-02', 'Iran Submits 14-Point Peace Proposal to US via Pakistan', [A]),
      ev('peace', 'b', '2026-05-03', 'Iran Submits 14-Point Counter-Proposal to US via Pakistan', [`${A}?utm_source=x`]),
      ev('trump', 'c', '2026-05-09', 'Iran Submits 14-Point Proposal', [A]),
      ev('iran', 'd', '2026-05-02', 'Same tracker', [A]),
    ];
    const pairs = candidatePairs(evs);
    expect(pairs.map((p) => `${p.a}|${p.b}`)).toEqual(['iran/a|peace/b', 'iran/d|peace/b']);
    expect(pairs[0]).toMatchObject({ days: 1, articles: [A.replace('https://www.', '')] });
  });
  it('ignores roundup articles cited by many events', () => {
    const evs = Array.from({ length: MAX_EVENTS_PER_ARTICLE + 1 }, (_, i) => ev(`t${i}`, 'x', '2026-05-02', 'Same Title Here Again', [B]));
    expect(candidatePairs(evs)).toEqual([]);
  });
});

describe('confirmRule', () => {
  it('needs the titles to agree, more strongly across days', () => {
    expect(confirmRule({ overlap: 0.7, common: 3, sharedTitleEntities: [], days: 2 })).toBe(0);
    expect(confirmRule({ overlap: 0.55, common: 4, sharedTitleEntities: [], days: 0 })).toBe(1);
    expect(confirmRule({ overlap: 0.55, common: 4, sharedTitleEntities: [], days: 1 })).toBeNull();
    expect(confirmRule({ overlap: 0.45, common: 4, sharedTitleEntities: ['Q1'], days: 0 })).toBe(2);
    expect(confirmRule({ overlap: 0.45, common: 4, sharedTitleEntities: [], days: 0 })).toBeNull();
    expect(confirmRule({ overlap: 0.2, common: 1, sharedTitleEntities: ['Q1'], days: 0 })).toBeNull();
  });
});

describe('cluster', () => {
  const t1 = 'Russian Drone Strike Kills Five on Passenger Bus Near Nikopol';
  const t2 = 'Russian Drone Strike on Passenger Bus Near Nikopol Kills Five';
  it('groups confirmed pairs and leaves single-signal ones to the audit', () => {
    const evs = [ev('ukraine', 'a', '2026-09-16', t1, [B]), ev('ukraine-war', 'b', '2026-09-16', t2, [B]), ev('russia', 'c', '2026-09-16', 'Kremlin Comments on Talks', [B])];
    const r = cluster(evs, candidatePairs(evs));
    expect(r.happenings).toHaveLength(1);
    expect(r.happenings[0].members.map((m) => m.tracker).sort()).toEqual(['ukraine', 'ukraine-war']);
    expect(r.happenings[0].id).toBe(happeningId('2026-09-16', `${r.happenings[0].members[0].tracker}/${r.happenings[0].members[0].event}`));
    expect(r.happenings[0].id).toMatch(/^hp_20260916_[0-9a-f]{6}$/);
    expect(r.decisions.filter((d) => d.decision === 'single-signal')).toHaveLength(2);
  });
  it('never puts two events of one tracker together, and keeps no singleton', () => {
    const evs = [ev('ukraine', 'a', '2026-09-16', t1, [B]), ev('ukraine-war', 'b', '2026-09-16', t2, [B]), ev('ukraine', 'c', '2026-09-16', t2, [B])];
    const r = cluster(evs, candidatePairs(evs));
    expect(r.happenings).toHaveLength(1);
    expect(r.decisions.some((d) => d.decision === 'conflict')).toBe(true);
    for (const h of r.happenings) expect(h.members.length).toBeGreaterThan(1);
  });
  it('keeps an id the members already carry and honours a rejection', () => {
    const evs = [ev('ukraine', 'a', '2026-09-16', t1, [B], { happening: 'hp_20260916_abcdef' }), ev('ukraine-war', 'b', '2026-09-16', t2, [B])];
    expect(cluster(evs, candidatePairs(evs)).happenings[0].id).toBe('hp_20260916_abcdef');
    const r = cluster(evs, candidatePairs(evs), new Set(['ukraine-war/b|ukraine/a'.split('|').sort().join('|')]));
    expect(r.happenings).toEqual([]);
    expect(r.decisions[0].decision).toBe('rejected-override');
  });
  it('takes the title of the best-sourced member and unites the sources', () => {
    const evs = [
      ev('ukraine', 'a', '2026-09-16', t1, [B, 'https://example.org/2026/09/16/nikopol-bus-strike-report']),
      { ...ev('ukraine-war', 'b', '2026-09-16', t2, [B]), sources: [{ url: B, tier: 1 }] },
    ];
    const h = cluster(evs, candidatePairs(evs)).happenings[0];
    expect(h.title).toBe(t2);
    expect(h.sources[0]).toEqual({ url: B, tier: 1 });
    expect(h.sources).toHaveLength(2);
  });
});

describe('title-only pairs of related trackers (2026-12-19 audit, step 6 item 6)', () => {
  const declared = new Map<string, string[]>([
    ['saudi-arabia', ['yemen-conflict']],
    ['yemen-conflict', ['saudi-arabia', 'iran']],
    ['iran', []],
  ]);
  const t = 'Four Injured as Debris From Intercepted Houthi Missile Hits Riyadh Tower';
  const evs = [
    ev('saudi-arabia', 'a', '2026-12-03', t, ['https://www.arabnews.com/node/1']),
    ev('yemen-conflict', 'b', '2026-12-03', 'Debris From Intercepted Houthi Missile Hits Riyadh Tower, Four Injured', ['https://www.aljazeera.com/news/2']),
    // Rule 1, a day apart: only for topics that declare each other.
    ev('iran', 'c', '2026-12-04', t, ['https://www.bbc.com/news/3']),
    ev('yemen-conflict', 'd', '2026-12-06', t, ['https://www.reuters.com/4']),
  ];

  it('only trackers that declare each other related form a pair', () => {
    expect([...mutualRelatedPairs(declared)]).toEqual(['saudi-arabia|yemen-conflict']);
  });

  it('pairs agreeing titles within one day without a shared article, and clusters them', () => {
    const related = mutualRelatedPairs(declared);
    const pairs = titleOnlyPairs(evs, related);
    expect(pairs.map((p) => `${p.a}|${p.b}`)).toEqual(['saudi-arabia/a|yemen-conflict/b']);
    expect(pairs[0]).toMatchObject({ titleOnly: true, articles: [], days: 0 });
    // Nearly the same words on the same day need no declaration; a day apart they do.
    expect(titleOnlyPairs(evs, new Set()).map((p) => `${p.a}|${p.b}`)).toEqual(['saudi-arabia/a|yemen-conflict/b']);
    const r = cluster(evs, allPairs(evs, related));
    expect(r.happenings).toHaveLength(1);
    expect(r.happenings[0].members.map((m) => `${m.tracker}/${m.event}`)).toEqual(['saudi-arabia/a', 'yemen-conflict/b']);
    expect(r.happenings[0].articles).toEqual([]);
  });

  it('needs rule 1: a title-only pair does not confirm on the weaker bands, and an override still rejects it', () => {
    const p = { a: 'x/1', b: 'y/2', articles: [], titleOnly: true, days: 0, overlap: 0.55, common: 4, sharedTitleEntities: [] };
    const xs = [ev('x', '1', '2026-12-03', 'x', []), ev('y', '2', '2026-12-03', 'y', [])];
    expect(cluster(xs, [p]).decisions[0].decision).toBe('single-signal');
    expect(cluster(xs, [{ ...p, overlap: 0.8 }], new Set(['x/1|y/2'])).decisions[0].decision).toBe('rejected-override');
  });
});

describe('pairs a person read (2026-12-22)', () => {
  const evs = [ev('ukraine', 'a', '2026-09-16', 'Night strike leaves Kyiv dark', [B]), ev('ukraine-war', 'b', '2026-09-16', 'Drones hit two substations', [B]), ev('russia', 'c', '2026-09-16', 'Kremlin Comments on Talks', [B])];
  const pairs = candidatePairs(evs);

  it('a pair read as one fact is grouped, one read as two never is, whatever the rules or a link say', () => {
    const same = new Map([['ukraine-war/b|ukraine/a', true]]);
    expect(cluster(evs, pairs, new Set(), new Set(), same).happenings.map((h) => h.members.map((m) => m.event).sort())).toEqual([['a', 'b']]);
    const different = new Map([['ukraine-war/b|ukraine/a', false]]);
    const r = cluster(evs, pairs, new Set(), new Set(['ukraine-war/b|ukraine/a']), different);
    expect(r.happenings).toEqual([]);
    expect(r.decisions.find((d) => d.a === 'ukraine-war/b' && d.b === 'ukraine/a')).toMatchObject({ decision: 'read-different' });
  });

  it('estimates how much of what is one fact is grouped, from the share the random draw found', () => {
    const read = { verdicts: new Map([['ukraine-war/b|ukraine/a', true]]), unreadSameShare: 0.5 };
    const est = estimatedCoverage(cluster(evs, pairs, new Set(), new Set(), read.verdicts), read);
    // One confirmed, two nobody read at a half each.
    expect(est).toEqual({ sameFactPairs: 2, coverage: 0.5, unlinkedEvents: 1 });
    expect(estimatedCoverage(cluster([], []), read)).toEqual({ sameFactPairs: 0, coverage: 1, unlinkedEvents: 0 });
  });

  it('refuses a file with a pair it cannot read or with two verdicts for one pair', () => {
    expect(() => parseReadPairs({ pairs: [{ a: 'x/1', b: 'y/1' }] })).toThrow(/needs a, b and same/);
    expect(() => parseReadPairs({ pairs: [{ a: 'x/1', b: 'y/1', same: true }, { a: 'y/1', b: 'x/1', same: false }] })).toThrow(/two verdicts/);
    expect(parseReadPairs(undefined)).toEqual({ verdicts: new Map(), unreadSameShare: 0 });
  });

  it('the committed file is valid, and its pairs are events of two trackers', () => {
    const read = loadReadPairs(process.cwd());
    expect(read.verdicts.size).toBeGreaterThanOrEqual(250);
    expect(read.unreadSameShare).toBeGreaterThan(0);
    for (const key of read.verdicts.keys()) {
      const [a, b] = key.split('|').map((k) => k.split('/')[0]);
      expect(a, key).not.toBe(b);
    }
  });
});

describe('oneFactByTitle: two topics nobody declared related', () => {
  const says = (a: string, b: string) => oneFactByTitle(a, b, Math.round(titleOverlap(a, b) * 100) / 100, commonWords(a, b));
  it.each([
    ['Türkiye says its Russian S-400 air-defense systems have left the country', 'Turkey says its Russian-made S-400 missile systems have left the country'],
    ['Eisenkot says he will restore regular briefings for opposition leader Netanyahu', 'Eisenkot briefs Netanyahu and pledges regular updates for the opposition leader'],
    ['Venezuela Frees 39 Political Prisoners After Second Round of US-Backed Talks', 'Venezuela Frees 39 Political Prisoners After Post-Maduro Transition Talks'],
  ])('joins %s', (a, b) => expect(says(a, b)).toBe(true));
  it.each([
    ['Gaza death toll reaches 75,000, Health Ministry says', "Paraguay's flood death toll reaches 30, Interior Ministry says"],
    ['Pakistan says 22 militants and five soldiers died in northwest operations', 'Pakistan says 18 soldiers died in a militant attack in Noshki, Balochistan'],
    ['Philippine military counts 2,728 Chinese vessels in 2026, up from 1,531 in 2025', 'Taiwan counted about half as many Chinese military flights in 2026 as in 2025'],
  ])('not %s', (a, b) => expect(says(a, b)).toBe(false));
});
