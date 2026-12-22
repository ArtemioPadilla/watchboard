import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect } from 'vitest';
import {
  buildKeywordIndices,
  headlineKind,
  routeCandidate,
  type KeywordIndex,
  type RouteDecision,
} from '../src/lib/keyword-match';
import { loadAllTrackers } from '../scripts/lib/load-trackers-node.js';
import { buildTitleMatcher, titleEntities } from '../scripts/lib/entity-anchors';
import { loadEntityAnchors } from '../scripts/lib/entity-anchors-node';
import { loadCatalog } from '../scripts/ontology/extract-entities';
import { countryTrackers } from '../scripts/self-heal/country-trackers';
import { loadStates } from '../scripts/self-heal/states';

/**
 * Precision and recall of the light scan's keyword routing (P-11 of the
 * 2026-12 review), measured on a labelled fixture of real candidates.
 *
 * tests/fixtures/scan-scoring/candidates.json holds 318 headlines from the
 * triage logs, each with the decision and tracker(s) a reader would choose;
 * its header states the labelling policy and how the sample was drawn.
 * corpus.json is a snapshot of the active trackers' index inputs (slug, tags
 * + name, searchContext, and the focus entities scripts/lib/entity-anchors.ts
 * picks — what scripts/hourly-light-scan.ts feeds buildKeywordIndices), in
 * the scan's order, so tracker edits cannot move these numbers. The entities
 * a headline names come from the committed catalog (ontology/entities/,
 * ON-04) through the ON-05 extractor. Refresh the corpus deliberately:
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

interface CorpusEntry { slug: string; keywords: string[]; searchContext?: string; focusEntities?: string[]; historical?: boolean; frozen?: boolean; countryTracker?: boolean; conflictTracker?: boolean }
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
  const all = loadAllTrackers() as any[];
  const anchors = loadEntityAnchors(all);
  const countrySlugs = new Set(countryTrackers(all, loadStates()).values());
  return all
    .filter((t) => t.status === 'active')
    .map((t) => ({
      slug: t.slug,
      keywords: [...(Array.isArray(t.tags) ? t.tags : []), ...(t.name ? [t.name] : [])],
      searchContext: t.ai?.searchContext,
      focusEntities: anchors.bySlug.get(t.slug) ?? [],
      // What hourly-light-scan.ts passes too (routeCandidate's
      // historical-vs-live rule and its tie-break).
      ...(t.temporal === 'historical' ? { historical: true } : {}),
      ...(t.frozen ? { frozen: true } : {}),
      // The country-vs-conflict rule (2026-12-20).
      ...(countrySlugs.has(t.slug) ? { countryTracker: true } : {}),
      ...(t.domain === 'conflict' || t.domain === 'security' ? { conflictTracker: true } : {}),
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
/**
 * Rows added by the 2026-12-19 distribution audit: live misroutes of the
 * best tracker (an Indian coal-mine blast on the Serbia explosives-factory
 * tracker, UN peacekeepers killed in Syria and Lebanon on the Land of
 * Israel's deep history). The floors are measured on the rows before them,
 * so a floor only moves when the scoring does; these rows have their own
 * cases below and are reported with the rest.
 */
const AUDIT_NOTE = '2026-12-19 distribution audit (misroutes of the best tracker)';
const floorRows = candidates.filter((c) => c.note !== AUDIT_NOTE);
const indices = buildKeywordIndices(corpus);
/**
 * The same corpus without entity anchors: routing as it was before ON-11
 * (and before the historical/frozen flags of 2026-12-19, which came later).
 */
const keywordOnly = buildKeywordIndices(corpus.map(({ focusEntities: _, historical: _h, frozen: _f, countryTracker: _c, conflictTracker: _k, ...c }) => c));
const matcher = buildTitleMatcher(loadCatalog(join(__dirname, '..', 'ontology', 'entities')));

function route(
  c: Pick<FixtureCandidate, 'title' | 'source' | 'sourceTier'>,
  idx: Map<string, KeywordIndex> = indices,
  entities = true,
) {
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
    entities ? titleEntities(matcher, c.title) : undefined,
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
function measure(
  predict: (c: FixtureCandidate) => { decision: RouteDecision; tracker: string },
  rows: FixtureCandidate[] = floorRows,
): Record<Klass, Pr> {
  const acc: Record<Klass, { tp: number; predicted: number; expected: number }> = {
    alert: { tp: 0, predicted: 0, expected: 0 },
    queue: { tp: 0, predicted: 0, expected: 0 },
    discard: { tp: 0, predicted: 0, expected: 0 },
    actionable: { tp: 0, predicted: 0, expected: 0 },
  };
  for (const c of rows) {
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

function table(title: string, m: Record<Klass, Pr>, n = floorRows.length): string {
  const rows = (Object.keys(m) as Klass[]).map(
    (k) =>
      `  ${k.padEnd(10)} precision ${m[k].precision.toFixed(3)}  recall ${m[k].recall.toFixed(3)}` +
      `  (tp ${m[k].tp}, predicted ${m[k].predicted}, labelled ${m[k].expected})`,
  );
  return [`${title} — ${n} labelled candidates`, ...rows].join('\n');
}

const current = measure((c) => route(c));
const currentAll = measure((c) => route(c), candidates);
// Keyword and slug anchors only, on the same rows: the "before" of ON-11.
const withoutEntities = measure((c) => route(c, keywordOnly, false));
// What the light scan actually did at the time, with that day's corpus: the
// "before" column. Not comparable item by item (trackers were added and
// archived since), but it is what readers of the alerts saw.
const logged = measure((c) => ({ decision: c.logged.decision, tracker: c.logged.tracker ?? '' }));

/**
 * Measured on 2026-12-16 with entity anchors (ON-11), on the 318 rows;
 * rounded down. The 262 rows of 2026-12-08 gave, before → after ON-11:
 * alert 0.659/0.707 → 0.674/0.756, queue 0.642/0.542 → 0.645/0.563,
 * actionable 0.793/0.710 → 0.800/0.743, discard 0.561/0.696 → 0.576/0.671
 * (precision/recall); the "without entity anchors" table gives the same
 * comparison on all 318. Discard recall is the one rate that falls (0.707 →
 * 0.646 on the 318): headlines about Netanyahu's trial and a rally against
 * him (c199, c209, c301), labelled discard, now queue to israel-palestine
 * like the coalition headlines labelled queue (c138, c162, c263…), which
 * keywords cannot tell apart; an investor piece naming Nvidia next to an
 * event word ("launched", c286); and a market headline naming China and
 * Beijing, two names (c306).
 */
const FLOORS: Record<Klass, { precision: number; recall: number }> = {
  alert: { precision: 0.65, recall: 0.72 },
  // 2026-12-19: 0.700/0.640 → 0.712/0.651 and actionable 0.836/0.797 →
  // 0.844/0.805 with the historical-vs-live rule (russia → ukraine on
  // Russian strikes in Ukraine, c090, c260); alert and discard unchanged.
  queue: { precision: 0.71, recall: 0.65 },
  discard: { precision: 0.56, recall: 0.64 },
  actionable: { precision: 0.84, recall: 0.8 },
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
    console.info(
      `\n${table('routeCandidate (now)', current)}\n\n${table('routeCandidate (now), with the 2026-12-19 audit rows', currentAll, candidates.length)}` +
        `\n\n${table('without entity anchors', withoutEntities)}` +
        `\n\n${table('light scan as logged', logged)}\n`,
    );
    for (const k of Object.keys(FLOORS) as Klass[]) {
      expect(current[k].precision, `${k} precision`).toBeGreaterThanOrEqual(FLOORS[k].precision);
      expect(current[k].recall, `${k} recall`).toBeGreaterThanOrEqual(FLOORS[k].recall);
    }
  });

  it('entity anchors raise alert, queue and actionable precision and recall (ON-11)', () => {
    for (const k of ['alert', 'queue', 'actionable'] as const) {
      expect(current[k].precision, `${k} precision`).toBeGreaterThanOrEqual(withoutEntities[k].precision);
      expect(current[k].recall, `${k} recall`).toBeGreaterThan(withoutEntities[k].recall);
    }
    // Fewer headlines that belong nowhere reach the heavy scan's queue.
    expect(current.discard.precision).toBeGreaterThan(withoutEntities.discard.precision);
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

describe('entity anchors (ontology ON-11)', () => {
  it('a Houthi attack goes to one tracker and is queued for every tracker that follows the Houthis', () => {
    for (const c of byTitle('Houthis trade blame for deadly strikes on Taiz market')) {
      const r = route(c);
      expect(r).toMatchObject({ decision: 'alert', tracker: 'yemen-conflict' });
      expect([...r.alsoTrackers].sort()).toEqual(['mecca-defense-pact', 'saudi-arabia']);
    }
  });

  it('names absent from the tags count: María Corina Machado queues to venezuela', () => {
    for (const c of byTitle('María Corina Machado regresa a Venezuela')) {
      expect(route(c, keywordOnly, false).decision).toBe('discard');
      expect(route(c)).toMatchObject({ decision: 'queue', tracker: 'venezuela' });
    }
  });

  it('a one-word alias is no anchor: Paraguay\'s Peña never reaches pena-nieto-presidency', () => {
    for (const fragment of ['Santiago Peña', "Paraguay's Peña resigns"]) {
      for (const c of byTitle(fragment)) expect(route(c).alsoTrackers, c.title).not.toContain('pena-nieto-presidency');
    }
  });

  it('an entity the tags do not name needs an event or a second name: Nasdaq market chatter is discarded', () => {
    for (const c of byTitle('Nasdaq Rallies In Tech Turnaround')) expect(route(c).decision).toBe('discard');
  });

  it('an excluded pair never anchors: the WHO on Cuba stays with cuba-crises and does not alert', () => {
    for (const c of byTitle('WHO chief calls on US to lift oil blockade on Cuba')) {
      const r = route(c);
      expect(r).toMatchObject({ decision: 'queue', tracker: 'cuba-crises' });
      expect(r.alsoTrackers).toEqual([]);
    }
  });

  it('discards reach no extra tracker', () => {
    for (const c of candidates) {
      const r = route(c);
      if (r.decision === 'discard') expect(r.alsoTrackers, c.id).toEqual([]);
      expect(r.alsoTrackers, c.id).not.toContain(r.tracker);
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

describe('cases named in the 2026-12-19 distribution audit', () => {
  const audit = candidates.filter((c) => c.note === AUDIT_NOTE);

  it('the audit rows are in the fixture', () => {
    expect(audit.map((c) => c.id)).toEqual(['c319', 'c320', 'c321', 'c322', 'c323', 'c324', 'c325', 'c326']);
  });

  it('an Indian coal-mine blast is not the Serbia explosives-factory tracker, and never an alert there', () => {
    for (const c of byTitle('coal mine')) {
      const r = route(c);
      expect(r.tracker, c.title).not.toBe('serbia-explosives-factory-blast');
      expect(r.decision, c.title).not.toBe('discard');
    }
    // A tie on "India" between india, india-youth-uprising (frozen) and
    // india-pakistan-conflict (whose slug names Pakistan too) goes to india.
    for (const c of [...byTitle('coal mine'), ...byTitle('mine blast')]) expect(route(c).tracker, c.title).toBe('india');
  });

  it('UN peacekeepers killed in Syria and Lebanon go to the live tracker of where it happened, not the Land of Israel', () => {
    for (const c of [...byTitle('peacekeepers'), ...byTitle('killed UN personnel')]) {
      const r = route(c);
      expect(r.tracker, c.title).not.toBe('israel');
      expect(c.expected.trackers, c.title).toContain(r.tracker);
    }
  });

  it('on the audit rows the routing is right where it used to be wrong (actionable tracker)', () => {
    const m = measure((c) => route(c), audit);
    const logged = measure((c) => ({ decision: c.logged.decision, tracker: c.logged.tracker ?? '' }), audit);
    expect(logged.actionable.tp).toBe(0);
    expect(m.actionable.tp).toBe(audit.length);
  });
});

/**
 * Country tracker or conflict tracker (2026-12-20). The 36 public alerts of
 * 13–20 Dec 2026, labelled in tests/fixtures/scan-scoring/alerts-2026-12.json
 * (policy in its header): 9 went to the wrong tracker (25 %) — the country
 * tracker took war headlines (`ukraine` over ukraine-war, `iran`'s deep
 * history over iran-conflict), and before the 2026-12-19 fixes an Indian mine
 * blast went to the Serbian factory tracker and UN peacekeepers to the Land of
 * Israel. Measured on the snapshot corpus plus the trackers created since
 * that the labels need.
 */
describe('public alerts of 13–20 Dec 2026: country tracker vs conflict tracker', () => {
  interface AlertRow { id: string; title: string; source: string; sourceTier?: 1 | 2 | 3; logged: { tracker: string }; expected: { decision: RouteDecision; trackers: string[] } }
  const replay = JSON.parse(readFileSync(join(DIR, 'alerts-2026-12.json'), 'utf8')) as { extraCorpus: CorpusEntry[]; alerts: AlertRow[] };
  const idx = buildKeywordIndices([...corpus, ...replay.extraCorpus]);
  const routed = (title: string, source = 'bsky:reuters.com', sourceTier: 1 | 2 | 3 | undefined = 2) => route({ title, source, sourceTier }, idx);
  /** At most this many of the 36 on the wrong tracker (< 5 %): measured 0 on 2026-12-20. */
  const MAX_WRONG = 1;

  it('has the 36 alerts, every label a known tracker', () => {
    expect(replay.alerts).toHaveLength(36);
    const slugs = new Set([...corpus, ...replay.extraCorpus].map((t) => t.slug));
    for (const a of replay.alerts) for (const s of a.expected.trackers) expect(slugs.has(s), `${a.id}: ${s}`).toBe(true);
  });

  it('the wrong-tracker rate falls from 9/36 as sent to at most 1/36', () => {
    const wrongLogged = replay.alerts.filter((a) => !a.expected.trackers.includes(a.logged.tracker));
    const wrongNow = replay.alerts.filter((a) => !a.expected.trackers.includes(routed(a.title, a.source, a.sourceTier).tracker));
    console.info(`\nalert replay (36): wrong tracker as sent ${wrongLogged.length}, routeCandidate now ${wrongNow.length}` +
      (wrongNow.length ? `: ${wrongNow.map((a) => `${a.id} → ${routed(a.title, a.source, a.sourceTier).tracker}`).join(', ')}` : ''));
    expect(wrongLogged.map((a) => a.id)).toEqual(['a09', 'a22', 'a25', 'a26', 'a29', 'a32', 'a34', 'a35', 'a36']);
    expect(wrongNow.length).toBeLessThanOrEqual(MAX_WRONG);
  });

  it('war headlines go to the conflict tracker, and keep their alert', () => {
    for (const [title, slug] of [
      ['Ukraine says it has identified suspect in Kyiv car bomb that killed senior general', 'ukraine-war'],
      ["Putin tells G20 Ukraine war is not an invasion as Burnham urges him to 'end killing now'", 'ukraine-war'],
      ['Iran said nearly 500 smuggled weapons have been discovered and seized by the Ministry of Intelligence in the past month.', 'iran-conflict'],
    ] as const) {
      expect(routed(title)).toMatchObject({ tracker: slug, decision: 'alert' });
    }
  });

  it('domestic politics and other news stay with the country tracker', () => {
    // Brazil's president on a meeting: brazil, not mexico (the historical rule moved it).
    expect(routed("Brazilian President Luiz Inacio Lula da Silva said Brazil, Canada and Mexico launched a 'new framework for cooperation' following a meeting on the G20 sidelines").tracker).toBe('brazil');
    // An attack on the president is no war: colombia, not the Colombia earthquake tracker.
    expect(routed('Colombia starts process to extradite four suspects in attack on president to US reut.rs/4tZXAEn').tracker).toBe('colombia');
    // A mine blast is no armed conflict: india, not india-pakistan-conflict.
    expect(routed('Death toll from India coal mine explosion rises to 42 https://aje.news/v0wc5g').tracker).toBe('india');
  });

  it('headlineKind tells armed conflict from domestic politics', () => {
    expect(headlineKind('Russian missiles hit Kharkiv overnight')).toBe('conflict');
    expect(headlineKind('Escaped tiger in India captured after a search with drones and elephants')).toBe('neutral');
    expect(headlineKind("Ukraine's parliament approves 2027 budget")).toBe('domestic');
    expect(headlineKind('Death toll from India coal mine explosion rises to 42')).toBe('neutral');
  });
});

/**
 * T2 (2026-12-22): 121 more alert-level headlines, labelled before the rules
 * they led to were written. In the week of 14 December 10.3 % of the alerts
 * sent went to the wrong tracker; on this set the rules of 2026-12-20 sent 17
 * (14 %). Replayed over the 20,241 headlines the light scan saw since
 * October, the new rules move 228; of the 18 the heavy scan had its own
 * verdict on, it agrees with 17 of the new trackers and with none of the old.
 */
describe('public alerts of 8–22 Dec 2026: the wrong-tracker rate (T2)', () => {
  const MAX_WRONG = 2; // measured 1 of 119

  interface Row { id: string; title: string; source: string; sourceTier?: 1 | 2 | 3; expected: { decision: RouteDecision; trackers: string[] } }
  const { extraCorpus } = JSON.parse(readFileSync(join(DIR, 'alerts-2026-12.json'), 'utf8')) as { extraCorpus: CorpusEntry[] };
  const { alerts } = JSON.parse(readFileSync(join(DIR, 'alerts-2026-12b.json'), 'utf8')) as { alerts: Row[] };
  const idx = buildKeywordIndices([...corpus, ...extraCorpus]);
  const routed = alerts.map((a) => ({ a, r: route(a, idx) }));
  const of = (words: string) => {
    const hit = routed.find(({ a }) => a.title.includes(words));
    if (!hit) throw new Error(`no headline with "${words}"`);
    return hit.r;
  };

  it('labels name trackers of the corpus', () => {
    const slugs = new Set([...corpus, ...extraCorpus].map((c) => c.slug));
    expect(alerts.flatMap((a) => a.expected.trackers).filter((s) => !slugs.has(s))).toEqual([]);
  });

  it('at most two alerts go to a tracker the label does not accept', () => {
    const wrong = routed.filter(({ a, r }) => r.decision === 'alert' && !a.expected.trackers.includes(r.tracker));
    expect(wrong.length, wrong.map(({ a, r }) => `${r.tracker} (${a.expected.trackers}): ${a.title.slice(0, 80)}`).join('\n')).toBeLessThanOrEqual(MAX_WRONG);
  });

  it('no headline worth an alert stops being one', () => {
    const lost = routed.filter(({ a, r }) => a.expected.decision === 'alert' && r.decision !== 'alert');
    expect(lost.map(({ a, r }) => `${r.decision} ${r.tracker}: ${a.title.slice(0, 80)}`)).toEqual([]);
  });

  it.each([
    ['Putin has agreed to a holiday ceasefire', 'ukraine-war', 'a war headline follows the person it names out of the country tracker'],
    ['Houthi-run media blames Saudi Arabia', 'yemen-conflict', 'and goes where its own words are'],
    ['two other Ukrainian officers killed', 'ukraine-war', 'a general killed is the war'],
    ['arrest warrant for ex-army chief', 'lebanon', 'a judge is not, whoever the warrant is for'],
    ['heeded a call from Benjamin Netanyahu', 'israel', 'nor is a demonstration'],
    ['invades pitch', 'iran', 'nor a pitch invasion'],
    ['short-range ballistic missiles off its west coast', 'north-korea', 'Seoul only says so'],
    ['Bangladesh nuclear plant', 'russia', 'the Times of India is where the paper is'],
  ])('%s → %s (%s)', (words, tracker) => {
    expect(of(words).tracker).toBe(tracker);
  });

  it('a singer’s obituary is no alert of a conflict tracker', () => {
    expect(of('MasterChef').decision).toBe('queue');
  });
});
