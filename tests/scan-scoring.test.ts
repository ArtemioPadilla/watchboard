import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect } from 'vitest';
import {
  buildKeywordIndices,
  routeCandidate,
  type KeywordIndex,
  type RouteDecision,
} from '../src/lib/keyword-match';
import { loadAllTrackers } from '../scripts/lib/load-trackers-node.js';

/**
 * Precision and recall of the light scan's keyword routing (P-11 of the
 * 2026-12 review), measured on a labelled fixture of real candidates.
 *
 * tests/fixtures/scan-scoring/candidates.json holds 262 headlines from the
 * triage logs, each with the decision and tracker(s) a reader would choose;
 * its header states the labelling policy and how the sample was drawn.
 * corpus.json is a snapshot of the active trackers' index inputs (slug, tags
 * + name, searchContext — what scripts/hourly-light-scan.ts feeds
 * buildKeywordIndices), in the scan's order, so tracker edits cannot move
 * these numbers. Refresh it deliberately:
 *
 *   UPDATE_SCAN_CORPUS=1 npx vitest run tests/scan-scoring.test.ts
 *
 * then re-check the labels whose trackers changed and re-measure the floors.
 *
 * The floors below are the numbers measured when the scoring was tuned,
 * rounded down. Raise them when a change improves the scoring; a change that
 * lowers one has to say why in its PR.
 */

const DIR = join(__dirname, 'fixtures', 'scan-scoring');

interface CorpusEntry { slug: string; keywords: string[]; searchContext?: string }
interface FixtureCandidate {
  id: string;
  title: string;
  source: string;
  sourceTier?: 1 | 2 | 3;
  logged: { at: string; decision: RouteDecision; tracker: string | null; score: number };
  expected: { decision: RouteDecision; trackers: string[] };
  note?: string;
}

function snapshotCorpus(): CorpusEntry[] {
  return (loadAllTrackers() as any[])
    .filter((t) => t.status === 'active')
    .map((t) => ({
      slug: t.slug,
      keywords: [...(Array.isArray(t.tags) ? t.tags : []), ...(t.name ? [t.name] : [])],
      searchContext: t.ai?.searchContext,
    }));
}

if (process.env.UPDATE_SCAN_CORPUS === '1') {
  const rows = snapshotCorpus().map((e) => '  ' + JSON.stringify(e));
  writeFileSync(join(DIR, 'corpus.json'), `[\n${rows.join(',\n')}\n]\n`);
}

const corpus: CorpusEntry[] = JSON.parse(readFileSync(join(DIR, 'corpus.json'), 'utf8'));
const fixture = JSON.parse(readFileSync(join(DIR, 'candidates.json'), 'utf8')) as {
  candidates: FixtureCandidate[];
};
const candidates = fixture.candidates;
const indices = buildKeywordIndices(corpus);

function route(c: Pick<FixtureCandidate, 'title' | 'source' | 'sourceTier'>, idx: Map<string, KeywordIndex> = indices) {
  return routeCandidate(
    {
      title: c.title,
      url: '',
      source: c.source,
      timestamp: '',
      matchedTracker: null,
      feedOrigin: 'rss',
      sourceTier: c.sourceTier,
    },
    idx,
  );
}

type Klass = RouteDecision | 'actionable';
interface Pr { precision: number; recall: number; tp: number; predicted: number; expected: number }

/**
 * Per decision: a prediction is a true positive when the decision matches
 * and, for alert/queue, the tracker is one the label accepts. "actionable"
 * merges alert and queue — what reaches a human or the heavy scan at all —
 * and requires the right tracker.
 */
function measure(predict: (c: FixtureCandidate) => { decision: RouteDecision; tracker: string }): Record<Klass, Pr> {
  const acc: Record<Klass, { tp: number; predicted: number; expected: number }> = {
    alert: { tp: 0, predicted: 0, expected: 0 },
    queue: { tp: 0, predicted: 0, expected: 0 },
    discard: { tp: 0, predicted: 0, expected: 0 },
    actionable: { tp: 0, predicted: 0, expected: 0 },
  };
  for (const c of candidates) {
    const got = predict(c);
    const want = c.expected;
    const rightTracker = want.trackers.includes(got.tracker);
    acc[got.decision].predicted++;
    acc[want.decision].expected++;
    if (got.decision === want.decision && (got.decision === 'discard' || rightTracker)) acc[got.decision].tp++;
    const gotAct = got.decision !== 'discard';
    const wantAct = want.decision !== 'discard';
    if (gotAct) acc.actionable.predicted++;
    if (wantAct) acc.actionable.expected++;
    if (gotAct && wantAct && rightTracker) acc.actionable.tp++;
  }
  const out = {} as Record<Klass, Pr>;
  for (const [k, v] of Object.entries(acc) as [Klass, (typeof acc)[Klass]][]) {
    out[k] = {
      ...v,
      precision: v.predicted ? v.tp / v.predicted : 0,
      recall: v.expected ? v.tp / v.expected : 0,
    };
  }
  return out;
}

function table(title: string, m: Record<Klass, Pr>): string {
  const rows = (Object.keys(m) as Klass[]).map(
    (k) =>
      `  ${k.padEnd(10)} precision ${m[k].precision.toFixed(3)}  recall ${m[k].recall.toFixed(3)}` +
      `  (tp ${m[k].tp}, predicted ${m[k].predicted}, labelled ${m[k].expected})`,
  );
  return [`${title} — ${candidates.length} labelled candidates`, ...rows].join('\n');
}

const current = measure((c) => route(c));
// What the light scan actually did at the time, with that day's corpus: the
// "before" column. Not comparable item by item (trackers were added and
// archived since), but it is what readers of the alerts saw.
const logged = measure((c) => ({ decision: c.logged.decision, tracker: c.logged.tracker ?? '' }));

/** Measured on 2026-12-08 after tuning; rounded down. */
const FLOORS: Record<Klass, { precision: number; recall: number }> = {
  alert: { precision: 0.65, recall: 0.7 },
  queue: { precision: 0.64, recall: 0.54 },
  discard: { precision: 0.56, recall: 0.69 },
  actionable: { precision: 0.79, recall: 0.71 },
};

describe('scan-scoring fixture', () => {
  it('is large enough and internally consistent', () => {
    expect(candidates.length).toBeGreaterThanOrEqual(150);
    expect(new Set(candidates.map((c) => c.id)).size).toBe(candidates.length);
    expect(new Set(candidates.map((c) => c.title)).size).toBe(candidates.length);
    const slugs = new Set(corpus.map((t) => t.slug));
    for (const c of candidates) {
      expect(['alert', 'queue', 'discard'], c.id).toContain(c.expected.decision);
      if (c.expected.decision === 'discard') expect(c.expected.trackers, c.id).toEqual([]);
      else expect(c.expected.trackers.length, c.id).toBeGreaterThan(0);
      for (const s of c.expected.trackers) expect(slugs.has(s), `${c.id}: unknown tracker ${s}`).toBe(true);
    }
    // Every class is represented well enough for its rates to mean something.
    for (const d of ['alert', 'queue', 'discard'] as const) {
      expect(candidates.filter((c) => c.expected.decision === d).length, d).toBeGreaterThanOrEqual(40);
    }
  });

  it('reports precision and recall per decision', () => {
    console.info(`\n${table('routeCandidate (now)', current)}\n\n${table('light scan as logged', logged)}\n`);
    for (const k of Object.keys(FLOORS) as Klass[]) {
      expect(current[k].precision, `${k} precision`).toBeGreaterThanOrEqual(FLOORS[k].precision);
      expect(current[k].recall, `${k} recall`).toBeGreaterThanOrEqual(FLOORS[k].recall);
    }
  });

  it('alerts are at least twice as precise as what the scan logged', () => {
    // The audit's finding: of 20 sampled alerts, ~8 were breaking news on the
    // right tracker. Guard the size of the fix, not just its floor.
    expect(current.alert.precision).toBeGreaterThanOrEqual(2 * logged.alert.precision - 0.05);
  });
});

/** Fixture rows by a fragment of their title, so the cases read as prose. */
function byTitle(fragment: string): FixtureCandidate[] {
  const rows = candidates.filter((c) => c.title.includes(fragment));
  expect(rows.length, `no fixture row contains "${fragment}"`).toBeGreaterThan(0);
  return rows;
}

describe('cases named in the 2026-12 latency audit', () => {
  it('MH370 is not MH17', () => {
    for (const c of byTitle('MH370')) {
      expect(route(c).tracker, c.title).not.toBe('mh17-shootdown');
      expect(route(c).decision, c.title).not.toBe('alert');
    }
  });

  it.each([
    ['hedgehog rescue center'],
    ['Nations League quarter-finals'],
    ['Concacaf Nations League'],
    ['Jennifer Hudson broke into song'],
    ['Spotify Wrapped 2026: Bad Bunny Named'],
    ['What is adenocarcinoma?'],
    ['How has the cost of living changed in France'],
    ['Why does Elon Musk want to merge Tesla and SpaceX'],
  ])('does not alert on "%s"', (fragment) => {
    for (const c of byTitle(fragment)) expect(route(c).decision, c.title).not.toBe('alert');
  });

  it('country names alone do not route (Nations League → europe-climate-crisis-2026)', () => {
    for (const c of byTitle('Portugal draw Netherlands')) {
      expect(route(c).tracker).not.toBe('europe-climate-crisis-2026');
    }
  });

  it('Oman stories reach the Iran tracker', () => {
    for (const fragment of ['Iran attacks shipping navigation systems', 'fired on a commercial vessel in the Gulf of Oman']) {
      for (const c of byTitle(fragment)) {
        const r = route(c);
        expect(r.tracker, c.title).toBe('iran-conflict');
        expect(r.decision, c.title).not.toBe('discard');
      }
    }
  });

  it('the Taiz siege reaches the Yemen tracker', () => {
    for (const fragment of ['Taiz faces deadly siege', 'In Yemen\'s Taiz, shelling worsens', 'deadly strikes on Taiz market']) {
      for (const c of byTitle(fragment)) {
        const r = route(c);
        expect(r.tracker, c.title).toBe('yemen-conflict');
        expect(r.decision, c.title).not.toBe('discard');
      }
    }
  });

  it('Santiago Peña routes to Paraguay, not to Peña Nieto', () => {
    for (const fragment of ['Santiago Peña', "Paraguay's Peña resigns"]) {
      for (const c of byTitle(fragment)) {
        expect(route(c).tracker, c.title).toBe('paraguay-pena-impeachment');
      }
    }
  });

  it('Venezuela stories reach the Venezuela tracker', () => {
    for (const fragment of ['ordered airstrikes on sites in Venezuela', 'CAPTURED VENEZUELAN PRESIDENT', 'Maduro declares state of emergency']) {
      for (const c of byTitle(fragment)) {
        const r = route(c);
        expect(r.tracker, c.title).toBe('venezuela');
        expect(r.decision, c.title).not.toBe('discard');
      }
    }
  });

  it('the Pope\'s lung-cancer diagnosis still alerts', () => {
    for (const c of byTitle('Pope Leo diagnosed with lung cancer')) {
      expect(route(c)).toMatchObject({ decision: 'alert', tracker: 'pope-leo-health-crisis' });
    }
  });
});

describe('on the live tracker corpus', () => {
  // The fixture runs on a snapshot; these hold on whatever trackers exist now.
  const live = buildKeywordIndices(snapshotCorpus());

  it('MH370 is not MH17', () => {
    for (const c of byTitle('MH370')) expect(route(c, live).tracker, c.title).not.toBe('mh17-shootdown');
  });

  it('Santiago Peña routes to Paraguay while that tracker is active', () => {
    if (!live.has('paraguay-pena-impeachment')) return;
    for (const c of byTitle("Paraguay's Peña resigns")) {
      expect(route(c, live).tracker).toBe('paraguay-pena-impeachment');
    }
  });
});
