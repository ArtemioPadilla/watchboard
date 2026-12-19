import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EVENT_TYPES, EventTypesFileSchema, typeIdFor, type EventTypesFile } from '../../src/lib/ontology/event-types';
import { deterministicAlias, planEventTypes, run, untaggedTrackers, type ProvisionalFile } from './normalize-new-data';
import type { RawTypeStats } from './map-event-types';

const vocab = (aliases: Record<string, string>): EventTypesFile => EventTypesFileSchema.parse({ ...EVENT_TYPES, aliases });
const stats = (key: string, count = 2): RawTypeStats => ({ key, sample: key, count, examples: [{ tracker: 't', title: `A ${key}` }] });

describe('deterministicAlias', () => {
  const v = vocab({ strike: 'conflict.assault', naval: 'conflict', ceasefire: 'conflict.ceasefire', 'peace talks': 'diplomacy.talks', summit: 'diplomacy.talks', cultural: 'other' });

  it('takes the alias of a spelling variant', () => {
    expect(deterministicAlias('peace-talks', v)).toEqual({ typeId: 'diplomacy.talks', rule: 'variant:peace talks' });
    expect(deterministicAlias('strikes', v)).toEqual({ typeId: 'conflict.assault', rule: 'variant:strike' });
  });

  it('takes the one type its words agree on, else their shared group', () => {
    expect(deterministicAlias('drone strike', v)).toEqual({ typeId: 'conflict.assault', rule: 'token:strike' });
    expect(deterministicAlias('naval strikes', v)).toEqual({ typeId: 'conflict', rule: 'group' });
    expect(deterministicAlias('strike ceasefire', v)).toEqual({ typeId: 'conflict', rule: 'group' });
  });

  it('is `other` when nothing fits or the words disagree across groups; an alias to `other` is no signal', () => {
    expect(deterministicAlias('archaeology', v)).toEqual({ typeId: 'other', rule: 'other' });
    expect(deterministicAlias('cultural strike talks', v).typeId).toBe('conflict.assault');
    expect(deterministicAlias('strike-summit', v)).toEqual({ typeId: 'other', rule: 'other' });
  });
});

describe('planEventTypes', () => {
  const v = vocab({ strike: 'conflict.assault' });
  const corpus = new Map(['strike', 'archaeology', 'drone strike', 'other'].map((k) => [k, stats(k)]));

  it('aliases every unmapped raw type and records it as provisional', () => {
    const plan = planEventTypes(corpus, v, new Set(), null, '2026-12-19');
    expect(plan.added.map((a) => [a.raw, a.typeId, a.rule])).toEqual([
      ['archaeology', 'other', 'other'],
      ['drone strike', 'conflict.assault', 'token:strike'],
    ]);
    expect(Object.keys(plan.vocab.aliases)).toEqual(['archaeology', 'drone strike', 'strike']);
    for (const k of corpus.keys()) expect(typeIdFor(k, plan.vocab), k).toBeDefined();
    expect(plan.provisional.entries.archaeology).toMatchObject({ typeId: 'other', rule: 'other', count: 2, firstSeen: '2026-12-19' });
  });

  it('is idempotent, and releases entries the audit decided or a person changed', () => {
    const first = planEventTypes(corpus, v, new Set(), null, '2026-12-19');
    const again = planEventTypes(corpus, first.vocab, new Set(), first.provisional, '2026-12-20');
    expect(again.added).toEqual([]);
    expect(again.provisional).toEqual(first.provisional);

    const edited = vocab({ ...first.vocab.aliases, 'drone strike': 'conflict' });
    const later = planEventTypes(corpus, edited, new Set(['archaeology']), first.provisional, '2026-12-21');
    expect(later.released.sort()).toEqual(['archaeology', 'drone strike']);
    expect(later.provisional.entries).toEqual({});
  });
});

describe('run (files on disk)', () => {
  const ROOT = process.cwd();
  function fixture(): string {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'normalize-'));
    const write = (rel: string, value: unknown) => {
      fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
      fs.writeFileSync(path.join(root, rel), typeof value === 'string' ? value : JSON.stringify(value, null, 2) + '\n');
    };
    write('ontology/event-types.json', fs.readFileSync(path.join(ROOT, 'ontology/event-types.json'), 'utf8'));
    write('ontology/event-types-audit.json', { decisions: [] });
    write('trackers/a/tracker.json', { slug: 'a', name: 'A', status: 'active', tags: ['Nuclear', 'ceasefire'] });
    write('trackers/a/data/events/2026-12-19.json', [{ id: 'e1', type: 'Zz Novel Thing', title: 'x' }, { id: 'e2', type: 'Airstrike', title: 'y' }]);
    write('trackers/b/tracker.json', { slug: 'b', name: 'B', status: 'active', tags: ['nuclear'] });
    return root;
  }

  it('--write adds the alias and the provisional record, recounts the tags; a second run changes nothing', () => {
    const root = fixture();
    const audit = { version: 1, vocabulary: { version: 1, topics: 1 }, threshold: {}, question: 'q', trackers: {}, tags: { summary: { uses: 0 }, mapping: {} } };
    fs.writeFileSync(path.join(root, 'ontology/topics-audit.json'), JSON.stringify(audit));
    expect(run(root, ['--write'], '2026-12-19')).toBe(0);
    const v = JSON.parse(fs.readFileSync(path.join(root, 'ontology/event-types.json'), 'utf8'));
    expect(v.aliases['zz novel thing']).toBe('other');
    const prov = JSON.parse(fs.readFileSync(path.join(root, 'ontology/event-types-provisional.json'), 'utf8')) as ProvisionalFile;
    expect(Object.keys(prov.entries)).toEqual(['zz novel thing']);
    const topics = JSON.parse(fs.readFileSync(path.join(root, 'ontology/topics-audit.json'), 'utf8'));
    expect(topics.tags.summary.uses).toBe(3);
    expect(topics.tags.mapping.nuclear.trackers).toEqual(['a', 'b']);
    expect(topics.trackers).toEqual({});

    const snapshot = (p: string) => fs.readFileSync(path.join(root, p), 'utf8');
    const before = ['ontology/event-types.json', 'ontology/event-types-provisional.json', 'ontology/topics-audit.json'].map(snapshot);
    expect(run(root, ['--write'], '2026-12-20')).toBe(0);
    expect(['ontology/event-types.json', 'ontology/event-types-provisional.json', 'ontology/topics-audit.json'].map(snapshot)).toEqual(before);
  });

  it('without --write it writes nothing', () => {
    const root = fixture();
    const vocabBefore = fs.readFileSync(path.join(root, 'ontology/event-types.json'), 'utf8');
    expect(run(root, [], '2026-12-19')).toBe(0);
    expect(fs.readFileSync(path.join(root, 'ontology/event-types.json'), 'utf8')).toBe(vocabBefore);
    expect(fs.existsSync(path.join(root, 'ontology/event-types-provisional.json'))).toBe(false);
  });

  it('--gate fails on an active or draft tracker without tags, and can be scoped to one slug', () => {
    const root = fixture();
    fs.mkdirSync(path.join(root, 'trackers/c'), { recursive: true });
    fs.writeFileSync(path.join(root, 'trackers/c/tracker.json'), JSON.stringify({ slug: 'c', status: 'draft', tags: [] }));
    fs.mkdirSync(path.join(root, 'trackers/d'), { recursive: true });
    fs.writeFileSync(path.join(root, 'trackers/d/tracker.json'), JSON.stringify({ slug: 'd', status: 'archived' }));
    expect(untaggedTrackers(path.join(root, 'trackers'))).toEqual(['c']);
    expect(run(root, ['--gate'])).toBe(1);
    expect(run(root, ['--gate', '--slug', 'a'])).toBe(0);
    expect(run(root, ['--gate', '--slug', '../x'])).toBe(2);
  });

  it('the real corpus is already normalised (nothing to add, every active tracker tagged)', () => {
    expect(untaggedTrackers(path.join(ROOT, 'trackers'))).toEqual([]);
  });
});
