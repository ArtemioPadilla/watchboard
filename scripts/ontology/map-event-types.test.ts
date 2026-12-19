import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventTypesFileSchema, type EventTypesFile } from '../../src/lib/ontology/event-types';
import {
  applyDecision,
  buildRequest,
  collectRawTypes,
  decide,
  emptyAudit,
  pendingTypes,
  pickExamples,
  type RawTypeStats,
} from './map-event-types';

const label = (en: string) => ({ en, es: en, fr: en, pt: en });
const vocab = (aliases: Record<string, string> = {}): EventTypesFile =>
  EventTypesFileSchema.parse({
    version: 1,
    description: 'test',
    groups: [
      { id: 'diplomacy', label: label('Diplomacy'), definition: 'Diplomacy in general.' },
      { id: 'legal', label: label('Legal'), definition: 'Justice in general.' },
      { id: 'other', label: label('Other'), definition: 'Nothing fits.' },
    ],
    types: [
      { id: 'diplomacy.talks', group: 'diplomacy', plover: ['CONSULT'], label: label('Talks'), definition: 'Negotiations, meetings, summits.' },
      { id: 'diplomacy.statement', group: 'diplomacy', plover: ['ACCUSE'], label: label('Statement'), definition: 'Public positions of officials.' },
      { id: 'legal.judicial', group: 'legal', plover: [], label: label('Legal'), definition: 'Court rulings, trials, charges.' },
      { id: 'other', group: 'other', plover: [], label: label('Other'), definition: 'None of the types above fits.' },
    ],
    aliases,
  });

const stats = (key: string, count = 5): RawTypeStats => ({
  key,
  sample: key,
  count,
  examples: [{ tracker: 'demo', title: `A ${key} event` }],
});

const answer = (choice: string, confidence: number, probabilities: Record<string, number>) => ({
  answers: { typeId: { type: 'choice', choice, confidence, probabilities } },
});

const NOW = new Date('2026-12-14T00:00:00Z');

describe('collectRawTypes', () => {
  it('counts normalised raw types over partitions and timeline eras, with examples from several trackers', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'evtypes-'));
    const put = (rel: string, v: unknown) => {
      fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
      fs.writeFileSync(path.join(root, rel), JSON.stringify(v));
    };
    put('a/tracker.json', { slug: 'a' });
    put('a/data/events/2026-01-01.json', [
      { id: '1', type: 'Diplomatic', title: 'A one' },
      { id: '2', type: 'diplomatic ', title: 'A two' },
    ]);
    put('a/data/timeline.json', [{ era: 'x', events: [{ id: '3', type: 'legal', title: 'A three' }] }]);
    put('b/tracker.json', { slug: 'b', status: 'draft' });
    put('b/data/events/2026-01-02.json', [{ id: '4', type: 'DIPLOMATIC', title: 'B one' }, { id: '5', title: 'no type' }]);
    put('not-a-tracker/data/events/2026-01-01.json', [{ id: '6', type: 'ignored', title: 'x' }]);

    const s = collectRawTypes(root);
    expect([...s.keys()].sort()).toEqual(['diplomatic', 'legal']);
    expect(s.get('diplomatic')!.count).toBe(3);
    // One per tracker first (most uses first), then a second round.
    expect(s.get('diplomatic')!.examples).toEqual([
      { tracker: 'a', title: 'A one' },
      { tracker: 'b', title: 'B one' },
      { tracker: 'a', title: 'A two' },
    ]);
  });
});

describe('pickExamples', () => {
  it('takes at most three, spread over trackers, deterministically', () => {
    const by = new Map([
      ['z', ['z1']],
      ['m', ['m1', 'm2', 'm3']],
      ['a', ['a1']],
    ]);
    expect(pickExamples(by).map((e) => e.title)).toEqual(['m1', 'a1', 'z1']);
    expect(pickExamples(new Map([['m', ['m1', 'm2', 'm3', 'm4']]])).map((e) => e.title)).toEqual(['m1', 'm2', 'm3']);
  });
});

describe('buildRequest', () => {
  it('asks one choice question whose criteria are the vocabulary types with their definitions', () => {
    const req = buildRequest(stats('diplomatic'), vocab()) as any;
    expect(req.state['raw event type']).toBe('diplomatic');
    expect(req.state['example events of this type']).toEqual(['A diplomatic event (tracker: demo)']);
    expect(req.questions.typeId.type).toBe('choice');
    expect(Object.keys(req.questions.typeId.criteria)).toEqual(['diplomacy.talks', 'diplomacy.statement', 'legal.judicial', 'other']);
    expect(req.questions.typeId.criteria['diplomacy.talks']).toContain('Negotiations');
  });
});

describe('decide', () => {
  const v = vocab();

  it('accepts the chosen type at confidence >= 0.6', () => {
    const d = decide(stats('negotiation'), answer('diplomacy.talks', 0.81, { 'diplomacy.talks': 0.85, other: 0.15 }), v, 'm@r', NOW);
    expect(d).toMatchObject({ level: 'type', typeId: 'diplomacy.talks', accepted: true, confidence: 0.81 });
    expect(d.top2).toEqual([{ id: 'diplomacy.talks', p: 0.85 }, { id: 'other', p: 0.15 }]);
  });

  it('falls back to the group when the type is unsure but the group holds >= 0.6', () => {
    const d = decide(
      stats('diplomatic'),
      answer('diplomacy.talks', 0.42, { 'diplomacy.talks': 0.45, 'diplomacy.statement': 0.25, 'legal.judicial': 0.2, other: 0.1 }),
      v,
      'm@r',
      NOW,
    );
    expect(d).toMatchObject({ level: 'group', typeId: 'diplomacy', accepted: true, groupP: 0.7 });
  });

  it('maps to other below the bar at both levels, keeping the top 2', () => {
    const d = decide(stats('milestone'), answer('legal.judicial', 0.39, { 'legal.judicial': 0.4, 'diplomacy.talks': 0.35, other: 0.25 }), v, 'm@r', NOW);
    expect(d).toMatchObject({ level: 'other', typeId: 'other', accepted: false, choice: 'legal.judicial', confidence: 0.39 });
    expect(d.top2.map((x) => x.id)).toEqual(['legal.judicial', 'diplomacy.talks']);
  });

  it('a confident `other` is an accepted answer, not a low-confidence one', () => {
    const d = decide(stats('update'), answer('other', 0.9, { other: 0.92, 'legal.judicial': 0.08 }), v, 'm@r', NOW);
    expect(d).toMatchObject({ level: 'type', typeId: 'other', accepted: true });
  });

  it('throws on a malformed answer instead of mapping it', () => {
    expect(() => decide(stats('x'), { answers: {} }, v, 'm', NOW)).toThrow(/malformed/);
  });
});

describe('applyDecision + pendingTypes (idempotency)', () => {
  it('a second run over the same corpus asks nothing; --retry-low re-asks only low-confidence ones; hand aliases are never asked', () => {
    let v = vocab({ 'by hand': 'legal.judicial' });
    let audit = emptyAudit();
    const corpus = new Map(['diplomatic', 'milestone', 'by hand', 'other'].map((k) => [k, stats(k)]));
    // `other` is a type id already; `by hand` has an alias: neither is asked.
    expect(pendingTypes(corpus, v, audit).map((s) => s.key)).toEqual(['diplomatic', 'milestone']);

    const d1 = decide(stats('diplomatic'), answer('diplomacy.talks', 0.9, { 'diplomacy.talks': 0.9, other: 0.1 }), v, 'm', NOW);
    const d2 = decide(stats('milestone'), answer('legal.judicial', 0.3, { 'legal.judicial': 0.3, 'diplomacy.talks': 0.3, other: 0.4 }), v, 'm', NOW);
    ({ vocab: v, audit } = applyDecision(v, audit, d1));
    ({ vocab: v, audit } = applyDecision(v, audit, d2));

    expect(v.aliases).toEqual({ 'by hand': 'legal.judicial', diplomatic: 'diplomacy.talks', milestone: 'other' });
    expect(Object.keys(v.aliases)).toEqual(['by hand', 'diplomatic', 'milestone']); // sorted, stable diffs
    expect(audit.lowConfidence).toEqual(['milestone']);
    expect(audit.summary).toMatchObject({ rawTypes: 3, accepted: 1, acceptedAsType: 1, acceptedAsGroup: 0, lowConfidence: 1 });
    expect(() => EventTypesFileSchema.parse(v)).not.toThrow();

    expect(pendingTypes(corpus, v, audit)).toEqual([]);
    expect(pendingTypes(corpus, v, audit, true).map((s) => s.key)).toEqual(['milestone']);

    // Re-deciding replaces the earlier decision rather than appending a second one.
    const again = applyDecision(v, audit, { ...d2, typeId: 'diplomacy', level: 'group', accepted: true });
    expect(again.audit.decisions.filter((d) => d.raw === 'milestone')).toHaveLength(1);
    expect(again.audit.lowConfidence).toEqual([]);
  });

  it('asks about provisional aliases (normalize-new-data.ts) until the audit decides them', () => {
    let v = vocab({ 'by hand': 'legal.judicial', archaeology: 'other' });
    let audit = emptyAudit();
    const corpus = new Map(['by hand', 'archaeology'].map((k) => [k, stats(k)]));
    const provisional = new Set(['archaeology']);
    expect(pendingTypes(corpus, v, audit)).toEqual([]);
    expect(pendingTypes(corpus, v, audit, false, provisional).map((s) => s.key)).toEqual(['archaeology']);
    const d = decide(stats('archaeology'), answer('legal.judicial', 0.8, { 'legal.judicial': 0.8, other: 0.2 }), v, 'm', NOW);
    ({ vocab: v, audit } = applyDecision(v, audit, d));
    expect(v.aliases.archaeology).toBe('legal.judicial');
    expect(pendingTypes(corpus, v, audit, false, provisional)).toEqual([]);
  });
});
