import { describe, expect, it } from 'vitest';
import { lintEvent, toEventRef, type LintContext } from '../lib/event-lint';
import { happeningMatches, ingestStats, ontologyPlan, rollUpRuns } from './ingest-duplicates';
import type { Corpus, CorpusEvent } from './lib/corpus';
import { happeningId } from './lib/happenings';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Two real cross-tracker duplicates from the corpus (main, 2026-12-16).
// 1. Same article (SCMP) and agreeing titles: an ON-06 happening.
const aramcoSaudi = {
  id: 'aramco-riyadh-building-damaged-2026-11-08',
  title: 'Aramco administrative building in Riyadh damaged in attempted Houthi attack',
  sources: [
    { name: 'Al Jazeera', url: 'https://aljazeera.com/news/2026/11/8/saudi-arabia-intercepts-houthi-missiles-targeting-riyadh-eastern-province', tier: 2 },
    { name: 'SCMP', url: 'https://www.scmp.com/news/world/middle-east/article/3373700/saudi-aramco-building-riyadh-damaged-attempted-attack', tier: 2 },
  ],
};
const aramcoYemen = {
  id: 'aramco-riyadh-building-damaged-nov8-2026',
  title: 'Saudi Aramco Building in Riyadh Damaged in Houthi Missile Attack; Houthis Threaten Further Retaliation',
  sources: [
    { name: 'The New York Times', url: 'https://www.nytimes.com/2026/11/08/world/middleeast/saudi-aramco-tower-riyadh-hit.html', tier: 2 },
    { name: 'South China Morning Post', url: 'https://www.scmp.com/news/world/middle-east/article/3373700/saudi-aramco-building-riyadh-damaged-attempted-attack', tier: 2 },
  ],
};
// 2. No article in common (one side cites Google News), titles agree.
const debrisSaudi = {
  id: 'riyadh-tower-debris-2026-12-03',
  title: 'Debris from intercepted Houthi missile hits Riyadh tower, four hurt',
  sources: [{ name: 'Al Jazeera', url: 'https://www.aljazeera.com/news/2026/12/3/four-hurt-in-saudi-arabia-as-debris-from-houthi-missile-hits-riyadh-tower', tier: 2 }],
};
const debrisYemen = {
  id: 'debris-intercepted-houthi-missile-riyadh-tower-2026-12-03',
  title: 'Four injured as debris from intercepted Houthi missile hits Riyadh tower',
  sources: [{ name: 'Google News (aggregated)', url: 'https://news.google.com/rss/articles/CBMikAFBVV95cUxO?oc=5', tier: 4 }],
};

function corpusOf(rows: { tracker: string; date: string; ev: { id: string; title: string; sources: unknown[]; happening?: string } }[]): Corpus {
  const events: CorpusEvent[] = rows.map(({ tracker, date, ev }) => ({
    tracker, id: ev.id, date, title: ev.title, detail: '', type: 'military', sources: ev.sources as CorpusEvent['sources'],
    file: `trackers/${tracker}/data/events/${date}.json`, origin: 'partition', ...(ev.happening ? { happening: ev.happening } : {}),
  }));
  const trackers = new Map(['saudi-arabia', 'yemen-conflict'].map((slug) => [slug, { slug, status: 'active', config: {}, mapPoints: [] }]));
  return { trackers, events, texts: new Map() };
}

function lintAsNew(tracker: string, date: string, ev: Record<string, unknown>, matches: ReturnType<typeof happeningMatches>) {
  const self = { ...toEventRef(ev, tracker, `trackers/${tracker}/data/events/${date}.json`, date, true), order: 1 };
  const ctx: LintContext = {
    tracker, temporal: 'live', file: self.file, partitioned: true, self, corpus: [self], now: new Date('2026-12-16T00:00:00Z'),
    happeningMatches: matches.get(`${tracker}/${ev.id}`) ?? [],
  };
  return lintEvent({ year: 'Dec 3, 2026', type: 'military', ...ev }, ctx).issues.filter((i) => i.rule === 'duplicate-happening');
}

describe('duplicate-happening on real duplicates', () => {
  const root = process.cwd();
  const corpus = corpusOf([
    { tracker: 'saudi-arabia', date: '2026-11-08', ev: aramcoSaudi },
    { tracker: 'yemen-conflict', date: '2026-11-08', ev: aramcoYemen },
    { tracker: 'saudi-arabia', date: '2026-12-03', ev: debrisSaudi },
    // The day after: of one day, titles this close are joined when they are written (happenings.ts `oneFactByTitle`).
    { tracker: 'yemen-conflict', date: '2026-12-04', ev: debrisYemen },
  ]);
  const p = ontologyPlan(root, corpus);
  const newKeys = new Set([`yemen-conflict/${aramcoYemen.id}`, `yemen-conflict/${debrisYemen.id}`]);
  const matches = happeningMatches(p, newKeys);

  it('flags the copy that shares an article and a title (ON-06)', () => {
    const issues = lintAsNew('yemen-conflict', '2026-11-08', aramcoYemen, matches);
    expect(issues).toHaveLength(1);
    expect(issues[0].severity).toBe('warning');
    expect(issues[0].message).toContain(`same fact as saudi-arabia/${aramcoSaudi.id} (2026-11-08), ON-06 rule`);
  });

  it('flags the copy that cites a Google News link, by its title alone', () => {
    const issues = lintAsNew('yemen-conflict', '2026-12-04', debrisYemen, matches);
    expect(issues).toHaveLength(1);
    expect(issues[0].message).toContain('titles agree (ON-06 rule 1), no shared article');
    expect(issues[0].message).toContain(`set "happening": "${happeningId('2026-12-03', `saudi-arabia/${debrisSaudi.id}`)}"`);
  });

  it('does not flag an event that links the fact', () => {
    const link = matches.get(`yemen-conflict/${debrisYemen.id}`)![0].link!;
    expect(lintAsNew('yemen-conflict', '2026-12-04', { ...debrisYemen, happening: link }, matches)).toEqual([]);
  });

  it('counts them for the run metric: a pair ON-06 groups at write time is linked (ingest-graph.ts), the title-only copy is not', () => {
    const { stats, unlinked } = ingestStats(p, newKeys);
    expect(stats).toMatchObject({ newEvents: 2, duplicates: 1, titleOnly: 1, linked: 1, duplicateShare: 0.5 });
    // lint-new-events.ts hands the lint only these: the grouped copy is not reported.
    expect([...unlinked.keys()]).toEqual([`yemen-conflict/${debrisYemen.id}`]);
  });

  it('leaves unrelated events of the same days alone', () => {
    const other = { id: 'saudi-budget-2026-12-03', title: 'Saudi cabinet approves 2027 budget with lower oil price assumption', sources: [{ url: 'https://www.reuters.com/world/middle-east/saudi-budget-2026-12-03/', tier: 2 }] };
    const c = corpusOf([{ tracker: 'saudi-arabia', date: '2026-12-03', ev: debrisSaudi }, { tracker: 'yemen-conflict', date: '2026-12-03', ev: other }]);
    const m = happeningMatches(ontologyPlan(root, c), new Set([`yemen-conflict/${other.id}`]));
    expect(m.size).toBe(0);
  });
});

describe('rollUpRuns', () => {
  it('sums the ingest blocks of the window', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'runs-'));
    const block = { newEvents: 50, duplicates: 1, titleOnly: 1, linked: 2, sharedArticle: 3, examples: [] };
    fs.writeFileSync(path.join(dir, 'a.json'), JSON.stringify({ timestamp: '2026-12-10T14:00:00Z', ingest: block }));
    fs.writeFileSync(path.join(dir, 'b.json'), JSON.stringify({ timestamp: '2026-12-12T14:00:00Z', ingest: block }));
    fs.writeFileSync(path.join(dir, 'old.json'), JSON.stringify({ timestamp: '2026-11-01T14:00:00Z', ingest: block }));
    fs.writeFileSync(path.join(dir, 'none.json'), JSON.stringify({ timestamp: '2026-12-12T15:00:00Z' }));
    expect(rollUpRuns(dir, 14, new Date('2026-12-16T00:00:00Z'))).toMatchObject({ runs: 2, newEvents: 100, duplicates: 2, duplicateShare: 0.02 });
  });
});
