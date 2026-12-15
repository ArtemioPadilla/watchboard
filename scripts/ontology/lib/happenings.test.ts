import { describe, expect, it } from 'vitest';
import { candidatePairs, cluster, confirmRule, happeningId, MAX_EVENTS_PER_ARTICLE, type HpEvent } from './happenings';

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
