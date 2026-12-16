/**
 * ON-12: relations between events (causes / respondsTo) and the arcs built
 * on them.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  cueProblem,
  earlierOf,
  laterOf,
  proposeRelations,
  relationTypeOf,
  splitCue,
  type RelationEvent,
} from '../src/lib/ontology/relations';
import { activeArcs, addDays, buildArcs, followsLine, stepOf, type ArcEvent } from '../src/lib/ontology/arcs';
import { RelationFileSchema } from '../src/lib/ontology/schemas';
import { byMonth, monthFileText } from '../scripts/ontology/build-relations';

/** Filler events so that the words of the fixtures are rare in the tracker, as in a real one. */
const filler = (tracker: string, n = 40): RelationEvent[] =>
  Array.from({ length: n }, (_, i) => ({ tracker, id: `f${i}`, date: null, title: `Routine update number ${i} on general matters` }));

const ev = (tracker: string, id: string, date: string, title: string, detail?: string) => ({ tracker, id, date, title, ...(detail ? { detail } : {}) });

describe('cues', () => {
  it('splits a title at its cue and keeps the clause to the end of the phrase', () => {
    expect(splitCue('Uganda to withdraw air crew from Somalia after helicopter crash; more to come')).toMatchObject({
      head: 'Uganda to withdraw air crew from Somalia',
      cue: 'after',
      clause: 'helicopter crash',
      rule: 'consequence-cue',
    });
    expect(splitCue('IRGC strikes Bahrain in retaliation for US Hormuz strikes')?.rule).toBe('response-cue');
    expect(splitCue('Poland summons Israeli ambassador over discontinued kitchen probe')).toMatchObject({ cue: 'over', rule: 'response-cue' });
    expect(splitCue('Drone flies over Gaza City')).toBeNull(); // "over" without a deliberate act
    expect(splitCue('EU condemns Trump-Russia diesel deal')).toMatchObject({ cue: 'condemns', clause: 'Trump-Russia diesel deal' });
  });

  it('reads only explicit response cues in a detail', () => {
    expect(splitCue('Police deployed after stun grenades were suspended.', 'detail')).toBeNull();
    expect(splitCue('The IDF struck in response to a Hezbollah drone strike on a bulldozer.', 'detail')?.cue).toBe('in response to');
  });

  it('rejects time, duration and gatherings as causes', () => {
    const problem = (t: string) => cueProblem(splitCue(t)!);
    expect(problem('Escaped patients unaccounted 48 hours after the clinic fire')).toMatch(/duration/);
    expect(problem('Gaza unsafe after six months of ceasefire talks')).toMatch(/duration|gathering/);
    expect(problem('US markets reopen after Memorial Day')).toMatch(/moment/);
    expect(problem('US envoys meet Putin after Ukraine talks in Abu Dhabi')).toMatch(/gathering/);
    expect(problem('India passes deadline without responding to UN treaty demand')).toMatch(/negation/);
    expect(problem('Hamas begins succession after Mohammed Sinwar killing')).toBeNull();
  });

  it('types a deliberate act as respondsTo and an outcome as causes', () => {
    expect(relationTypeOf(splitCue('Pakistan summons Taliban envoy after Bajaur attack')!)).toBe('respondsTo');
    expect(relationTypeOf(splitCue('Markets stabilize after Muscat protocol')!)).toBe('causes');
    expect(relationTypeOf(splitCue('Qatar forced to halt LNG output after South Pars strike')!)).toBe('causes');
    expect(relationTypeOf(splitCue('Israeli forces arrest 53 following Neve Tzuf shooting')!)).toBe('respondsTo');
  });
});

describe('proposeRelations', () => {
  const t = 'somalia-conflict';
  const base = [
    ...filler(t),
    ev(t, 'crash', '2026-12-11', 'Thirteen killed in helicopter crash in Somalia, defence ministry says'),
    ev(t, 'withdraw', '2026-12-12', 'Uganda to withdraw remaining air crew from Somalia after helicopter crash'),
  ];

  it('links a later event to the earlier one its title names', () => {
    const { relations } = proposeRelations(base);
    expect(relations).toHaveLength(1);
    const r = relations[0];
    expect(r).toMatchObject({ type: 'respondsTo', source: 'title', cue: 'after', clause: 'helicopter crash', days: 1 });
    expect(laterOf(r).event).toBe('withdraw');
    expect(earlierOf(r).event).toBe('crash');
    // respondsTo reads "from reacts to to".
    expect(r.from.event).toBe('withdraw');
  });

  it('does not link an earlier event that only talks about the fact', () => {
    const { relations, skipped } = proposeRelations([
      ...filler(t),
      ev(t, 'blame', '2026-12-05', "Iran's military blames friendly fire for US F-16 crash in Strait of Hormuz"),
      ev(t, 'rescue', '2026-12-05', 'US F-16 pilot rescued by navy helicopter after crash near Strait of Hormuz'),
    ]);
    expect(relations).toHaveLength(0);
    expect(skipped[0].reason).toMatch(/talks about/);
  });

  it('does not link a roundup that names the fact only in a later part', () => {
    const { relations } = proposeRelations([
      ...filler(t),
      ev(t, 'roundup', '2026-04-21', 'Day 58: Fractura Total Day 10 — Webinar in 48 Hours; Teotihuacan Shooting Intensifies Security Debate'),
      ev(t, 'overhaul', '2026-04-22', 'Mexico Unveils Tourist Site Security Overhaul After Teotihuacan Shooting'),
    ]);
    expect(relations).toHaveLength(0);
  });

  it('refuses an ambiguous clause and anything beyond the window', () => {
    const ambiguous = proposeRelations([
      ...filler(t),
      ev(t, 'a', '2026-05-01', 'Militants attack Bajaur police post'),
      ev(t, 'b', '2026-05-02', 'Drone attack on Bajaur market kills five'),
      ev(t, 'c', '2026-05-03', 'Pakistan summons Afghan envoy after Bajaur attack'),
    ]);
    expect(ambiguous.relations).toHaveLength(0);
    expect(ambiguous.skipped[0].reason).toMatch(/ambiguous/);
    const late = proposeRelations([...filler(t), base[base.length - 2], { ...base[base.length - 1], date: '2026-12-30' }]);
    expect(late.relations).toHaveLength(0);
  });

  it('matches another tracker only from a title cue, and honours overrides', () => {
    const events = [
      ...filler('a'),
      ...filler('b'),
      ev('a', 'bomb', '2026-08-30', 'Car Bomb Explodes Outside Police Headquarters in Ojocaliente, Zacatecas'),
      ev('b', 'plan', '2026-09-02', 'SEDENA Activates Plan DN-III-E in Zacatecas Following Ojocaliente Car Bomb'),
    ];
    const { relations } = proposeRelations(events);
    expect(relations).toHaveLength(1);
    expect(relations[0]).toMatchObject({ source: 'title-cross', type: 'respondsTo' });
    const rejected = proposeRelations(events, { rejected: new Set(['b/plan|a/bomb']) });
    expect(rejected.relations).toHaveLength(0);
    expect(rejected.skipped.some((s) => /overrides/.test(s.reason))).toBe(true);
  });

  it('reads a detail only for an explicit response cue', () => {
    const l = 'lebanon';
    const events = [
      ...filler(l),
      ev(l, 'drone', '2026-07-29', 'Hezbollah Drone Strikes IDF Bulldozer Near Beaufort Ridge'),
      ev(l, 'tunnel', '2026-07-30', 'IDF Demolishes Hezbollah Tunnel Network Beneath Beaufort Ridge', 'The IDF said it acted in response to a Hezbollah drone strike on an IDF bulldozer a day earlier.'),
      ev(l, 'other', '2026-07-30', 'IDF Shells Southern Villages', 'The shelling came after a Hezbollah drone strike on an IDF bulldozer.'),
    ];
    const { relations } = proposeRelations(events);
    expect(relations.map((r) => `${r.source}:${laterOf(r).event}`)).toEqual(['detail:tunnel']);
  });

  it('writes month files the schema accepts, one relation per line', () => {
    const { relations } = proposeRelations(base);
    const [[month, list]] = [...byMonth(relations)];
    const text = monthFileText(month, list);
    expect(RelationFileSchema.parse(JSON.parse(text)).relations).toHaveLength(1);
    expect(text.split('\n').filter((l) => l.startsWith('    {'))).toHaveLength(1);
  });
});

describe('the committed relations', () => {
  const dir = join(process.cwd(), 'ontology', 'relations');
  const months = readdirSync(dir).filter((f) => /^\d{4}-\d{2}\.json$/.test(f));

  it('validate against RelationFileSchema', () => {
    expect(months.length).toBeGreaterThan(0);
    for (const f of months) expect(() => RelationFileSchema.parse(JSON.parse(readFileSync(join(dir, f), 'utf8')))).not.toThrow();
  });

  it('come with a hand-labelled sample of at least 60 proposals, at least 90 % right for the kept rules', () => {
    const sample = JSON.parse(readFileSync(join(dir, 'sample-labelled.json'), 'utf8')) as {
      entries: Array<{ set: string; correct: boolean }>;
    };
    expect(sample.entries.length).toBeGreaterThanOrEqual(60);
    for (const e of sample.entries) expect(typeof e.correct).toBe('boolean');
    const kept = sample.entries.filter((e) => e.set === 'kept');
    expect(kept.length).toBeGreaterThan(0);
    expect(kept.filter((e) => e.correct).length / kept.length).toBeGreaterThanOrEqual(0.9);
  });
});

describe('arcs', () => {
  const t = 'somalia-conflict';
  const events: ArcEvent[] = [
    ...filler(t),
    { tracker: t, id: 'crash', date: '2026-12-11', title: 'Thirteen killed in helicopter crash in Somalia, defence ministry says' },
    { tracker: t, id: 'withdraw', date: '2026-12-12', title: 'Uganda to withdraw remaining air crew from Somalia after helicopter crash' },
    { tracker: t, id: 'pirates1', date: '2026-12-01', title: 'Pirates seize Eureka tanker in Gulf of Aden' },
    { tracker: t, id: 'pirates2', date: '2026-12-03', title: 'Eureka tanker diverted to Puntland coast by pirates' },
    { tracker: t, id: 'alone', date: '2026-12-12', title: 'Parliament debates the budget' },
  ];
  const relations = proposeRelations(events).relations;

  it('chains a relation and a thread into arcs with at least two steps', () => {
    const arcs = buildArcs({ events, relations }, '2026-12-14');
    expect(arcs.map((a) => a.steps.map((s) => s.event))).toEqual([
      ['crash', 'withdraw'],
      ['pirates1', 'pirates2'],
    ]);
    expect(arcs[0].steps[1].link).toEqual({ kind: 'respondsTo', to: `${t}/crash` });
    expect(arcs[1].steps[1].link?.kind).toBe('thread');
  });

  it('keeps only arcs whose newest step is within ACTIVE_DAYS', () => {
    expect(activeArcs({ events, relations }, '2026-12-14').map((a) => a.id)).toEqual([`${t}/crash`]);
    expect(activeArcs({ events, relations }, addDays('2026-12-12', 4))).toEqual([]);
  });

  it('joins two trackers through a shared happening', () => {
    const shared: ArcEvent[] = [
      ...filler('x'),
      ...filler('y'),
      { tracker: 'x', id: 'e1', date: '2026-12-10', title: 'Strike hits port', happening: 'hp_20261210_aaaaaa' },
      { tracker: 'y', id: 'e2', date: '2026-12-10', title: 'Port struck overnight', happening: 'hp_20261210_aaaaaa' },
    ];
    const [arc] = buildArcs({ events: shared, relations: [] }, '2026-12-11');
    expect(arc.trackers).toEqual(['x', 'y']);
    expect(arc.steps[1].link?.kind).toBe('happening');
  });

  it('says what a step follows, or nothing when it would not fit', () => {
    const arcs = activeArcs({ events, relations }, '2026-12-14');
    const hit = stepOf(arcs, t, 'withdraw')!;
    expect(hit.previous?.event).toBe('crash');
    expect(followsLine(hit.previous!, 90)).toBe('Follows Dec 11: Thirteen killed in helicopter crash in Somalia, defence ministry says');
    expect(followsLine(hit.previous!, 40)).toBeNull();
    expect(stepOf(arcs, t, 'alone')).toBeNull();
  });
});
