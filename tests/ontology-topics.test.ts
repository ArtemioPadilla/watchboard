/**
 * ON-03: the topic vocabulary (ontology/topics.json, src/lib/ontology/topics.ts),
 * the assigner's pure logic (scripts/lib/topics.ts) and the corpus it wrote.
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  MAX_TOPICS_PER_TRACKER,
  MAX_VOCABULARY,
  MIN_TOPICS_PER_TRACKER,
  normalizeTag,
  TOPIC_IDS,
  TOPICS,
  TopicsFileSchema,
  TrackerTopicsSchema,
} from '../src/lib/ontology/topics';
import { TrackerConfigSchema } from '../src/lib/tracker-config';
import {
  classifyTags,
  desiredTopics,
  inputHash,
  decisionState,
  MIN_PROBABILITY,
  revertTopics,
  selectTopics,
  shortlist,
  SHORTLIST_MAX,
  spliceTopics,
  summarizeTags,
  textAlias,
  type TopicsAudit,
  type TrackerAudit,
  type TrackerInput,
} from '../scripts/lib/topics';
import { compactJson, loadTrackers } from '../scripts/ontology/assign-topics';

const ROOT = path.resolve(__dirname, '..');
const TRACKERS = path.join(ROOT, 'trackers');
const AUDIT_PATH = path.join(ROOT, 'ontology', 'topics-audit.json');

const input = (over: Partial<TrackerInput> = {}): TrackerInput => ({
  slug: 'x',
  name: 'X',
  description: '',
  status: 'active',
  tags: [],
  ...over,
});

describe('vocabulary', () => {
  it('validates, has at most 80 topics and unique kebab-case ids', () => {
    const raw = JSON.parse(fs.readFileSync(path.join(ROOT, 'ontology', 'topics.json'), 'utf8'));
    expect(TopicsFileSchema.safeParse(raw).success).toBe(true);
    expect(TOPICS.length).toBeLessThanOrEqual(MAX_VOCABULARY);
    expect(TOPIC_IDS.size).toBe(TOPICS.length);
  });

  it('labels every topic in en, es, fr and pt, and the translations are not the English copied', () => {
    for (const t of TOPICS) {
      for (const l of ['en', 'es', 'fr', 'pt'] as const) expect(t.label[l].trim(), `${t.id}.${l}`).not.toBe('');
    }
    // Some labels are legitimately identical (Cancer, Sport, Pollution); most are not.
    const copied = TOPICS.filter((t) => t.label.es === t.label.en && t.label.pt === t.label.en);
    expect(copied.length).toBeLessThan(5);
  });

  it('the file rejects a duplicate id and more than 80 topics', () => {
    const one = TOPICS[0];
    expect(TopicsFileSchema.safeParse({ version: 1, topics: [one, one] }).success).toBe(false);
    const many = Array.from({ length: MAX_VOCABULARY + 1 }, (_, i) => ({ ...one, id: `t-${i}` }));
    expect(TopicsFileSchema.safeParse({ version: 1, topics: many }).success).toBe(false);
  });

  it('aliases are already normalised', () => {
    for (const t of TOPICS) for (const a of t.aliases) expect(normalizeTag(a), `${t.id}: ${a}`).toBe(a);
  });

  it('normalizeTag folds case, diacritics and separators', () => {
    expect(normalizeTag('Niño 3.4')).toBe('nino-3-4');
    expect(normalizeTag('Fourth Transformation')).toBe('fourth-transformation');
    expect(normalizeTag('México')).toBe('mexico');
    expect(normalizeTag('post-9/11')).toBe('post-9-11');
  });
});

describe('TrackerConfigSchema.topics', () => {
  const base = JSON.parse(fs.readFileSync(path.join(TRACKERS, 'gaza-war', 'tracker.json'), 'utf8'));
  const withTopics = (topics: unknown) => ({ ...base, topics });

  it('is optional', () => {
    const { topics: _drop, ...rest } = base;
    expect(TrackerConfigSchema.safeParse(rest).success).toBe(true);
  });

  it('accepts 2–6 known topics and rejects unknown, repeated, too few or too many', () => {
    const ids = [...TOPIC_IDS];
    expect(TrackerConfigSchema.safeParse(withTopics(ids.slice(0, 2))).success).toBe(true);
    expect(TrackerConfigSchema.safeParse(withTopics(ids.slice(0, 6))).success).toBe(true);
    expect(TrackerConfigSchema.safeParse(withTopics(ids.slice(0, 1))).success).toBe(false);
    expect(TrackerConfigSchema.safeParse(withTopics(ids.slice(0, 7))).success).toBe(false);
    expect(TrackerConfigSchema.safeParse(withTopics([ids[0], ids[0]])).success).toBe(false);
    const bad = TrackerTopicsSchema.safeParse([ids[0], 'not-a-topic']);
    expect(bad.success).toBe(false);
    expect(bad.error!.issues[0].message).toContain('not-a-topic');
  });
});

describe('classifyTags', () => {
  const trackers = [
    input({ slug: 'a', tags: ['Nuclear', 'Mexico', 'Morena', 'tbilisi', 'governance'] }),
    input({ slug: 'b', tags: ['nuclear', 'immigration', 'Morena', 'gadget'] }),
    input({ slug: 'c', tags: ['gadget'] }),
  ];
  const byTag = new Map(classifyTags(trackers, TOPICS).map((e) => [e.tag, e]));

  it('merges spellings and maps aliases to topics', () => {
    expect(byTag.get('nuclear')).toMatchObject({ rule: 'mapped', forms: ['Nuclear', 'nuclear'], trackers: ['a', 'b'] });
    expect(byTag.get('nuclear')!.topics).toEqual(expect.arrayContaining(['nuclear-weapons', 'nuclear-power']));
    expect(byTag.get('immigration')!.topics).toContain('migration');
  });

  it('drops geography, entities and catch-alls, and flags frequent tags nothing explains', () => {
    expect(byTag.get('mexico')!.rule).toBe('geography');
    expect(byTag.get('tbilisi')!.rule).toBe('singleton');
    expect(byTag.get('governance')!.rule).toBe('catch-all');
    expect(byTag.get('gadget')!.rule).toBe('unmapped');
    // Morena is an alias of political-parties: an entity that signals a topic stays mapped (P2).
    expect(byTag.get('morena')!.rule).toBe('mapped');
  });
});

describe('shortlist', () => {
  it('ranks tag hits over text hits over domain fill, within bounds', () => {
    const list = shortlist(
      input({ tags: ['ceasefire'], description: 'A war and its humanitarian toll', domain: 'conflict' }),
      TOPICS,
    );
    expect(list[0].topic).toBe('peace-processes');
    expect(list[0].signals).toContain('tag:ceasefire');
    expect(list.map((c) => c.topic)).toEqual(expect.arrayContaining(['humanitarian-crisis', 'armed-conflict']));
    expect(list.length).toBeLessThanOrEqual(SHORTLIST_MAX);
    expect(list.length).toBeGreaterThanOrEqual(MIN_TOPICS_PER_TRACKER);
  });

  it('does not match ambiguous aliases in free text', () => {
    expect(textAlias('who')).toBe(false);
    expect(textAlias('ai')).toBe(true);
    const list = shortlist(input({ description: 'Those who skate on ice' }), TOPICS);
    expect(list.map((c) => c.topic)).not.toContain('public-health');
    expect(list.map((c) => c.topic)).not.toContain('migration');
  });
});

describe('selectTopics (bounds)', () => {
  const p = (...ps: number[]) => ps.map((v, i) => ({ topic: `t${i}`, p: v }));

  it('keeps everything at or above the threshold, most probable first', () => {
    expect(selectTopics(p(0.61, 0.9, 0.2, MIN_PROBABILITY))).toEqual({ topics: ['t1', 't0', 't3'], rule: 'threshold' });
  });

  it('caps at six', () => {
    const r = selectTopics(p(0.9, 0.9, 0.8, 0.8, 0.7, 0.7, 0.65, 0.95));
    expect(r.topics).toHaveLength(MAX_TOPICS_PER_TRACKER);
    expect(r.topics[0]).toBe('t7');
    expect(r.rule).toBe('threshold-capped');
  });

  it('fills to two with the next most probable', () => {
    expect(selectTopics(p(0.1, 0.7, 0.3))).toEqual({ topics: ['t1', 't2'], rule: 'top-k-fill' });
    expect(selectTopics(p(0.1, 0.2, 0.05))).toEqual({ topics: ['t1', 't0'], rule: 'top-k-fill' });
  });
});

describe('ownership and revert', () => {
  const prev = { written: ['space', 'astronomy'] } as TrackerAudit;

  it('applies when nothing is set or the script owns what is there', () => {
    expect(desiredTopics(undefined, undefined, ['music', 'sport'])).toEqual({ decision: 'applied', topics: ['music', 'sport'] });
    expect(desiredTopics(['space', 'astronomy'], prev, ['space', 'physics'])).toEqual({ decision: 'applied', topics: ['space', 'physics'] });
  });

  it('keeps what a person wrote or edited', () => {
    expect(desiredTopics(['space', 'music'], prev, ['space', 'physics'])).toEqual({ decision: 'declared', topics: ['space', 'music'] });
    expect(desiredTopics(['space', 'music'], undefined, ['space'])).toEqual({ decision: 'declared', topics: ['space', 'music'] });
  });

  it('revert removes only owned topics', () => {
    expect(revertTopics(['space', 'astronomy'], prev)).toEqual([]);
    expect(revertTopics(['space', 'music'], prev)).toEqual(['space', 'music']);
    expect(revertTopics(undefined, prev)).toBeUndefined();
  });
});

describe('spliceTopics', () => {
  const text = '{\n  "slug": "x",\n  "tags": [\n    "a",\n    "b"\n  ],\n  "sections": []\n}\n';

  it('inserts after tags, leaving every other byte, tags included, untouched', () => {
    const out = spliceTopics(text, ['space', 'music']);
    expect(out).toBe('{\n  "slug": "x",\n  "tags": [\n    "a",\n    "b"\n  ],\n  "topics": [\n    "space",\n    "music"\n  ],\n  "sections": []\n}\n');
    expect(JSON.parse(out).tags).toEqual(['a', 'b']);
  });

  it('is idempotent, replaces in place and removes back to the original bytes', () => {
    const once = spliceTopics(text, ['space', 'music']);
    expect(spliceTopics(once, ['space', 'music'])).toBe(once);
    const replaced = spliceTopics(once, ['sport', 'music', 'space']);
    expect(JSON.parse(replaced).topics).toEqual(['sport', 'music', 'space']);
    expect(spliceTopics(replaced, [])).toBe(text);
  });

  it('round-trips every real tracker.json byte for byte', () => {
    for (const slug of fs.readdirSync(TRACKERS)) {
      const file = path.join(TRACKERS, slug, 'tracker.json');
      if (!fs.existsSync(file)) continue;
      const original = fs.readFileSync(file, 'utf8');
      const without = spliceTopics(original, []);
      const withSome = spliceTopics(without, ['space', 'music']);
      expect(JSON.parse(withSome).tags, slug).toEqual(JSON.parse(original).tags);
      expect(spliceTopics(withSome, []), slug).toBe(without);
    }
  });
});

describe('inputHash (the idempotence cache)', () => {
  it('is stable for the same inputs and changes with the state or the candidates', () => {
    const t = input({ name: 'Gaza', tags: ['ceasefire'], domain: 'conflict' });
    const list = shortlist(t, TOPICS);
    const h = inputHash(decisionState(t), list, TOPICS);
    expect(inputHash(decisionState(t), shortlist(t, TOPICS), TOPICS)).toBe(h);
    expect(inputHash(decisionState({ ...t, description: 'other' }), list, TOPICS)).not.toBe(h);
    expect(inputHash(decisionState(t), list.slice(1), TOPICS)).not.toBe(h);
  });
});

describe('compactJson', () => {
  it('parses back to the same value', () => {
    const v = { a: [1, { b: 'x'.repeat(200) }], c: { d: [1, 2] } };
    expect(JSON.parse(compactJson(v))).toEqual(v);
  });
});

describe('the corpus', () => {
  const { inputs } = loadTrackers(TRACKERS);
  const audit = fs.existsSync(AUDIT_PATH) ? (JSON.parse(fs.readFileSync(AUDIT_PATH, 'utf8')) as TopicsAudit) : null;

  it('has an audit', () => {
    expect(audit).not.toBeNull();
  });

  it('every tracker.json with topics validates and has 2–6', () => {
    for (const t of inputs) {
      if (!t.topics) continue;
      expect(t.topics.length, t.slug).toBeGreaterThanOrEqual(MIN_TOPICS_PER_TRACKER);
      expect(t.topics.length, t.slug).toBeLessThanOrEqual(MAX_TOPICS_PER_TRACKER);
      const cfg = JSON.parse(fs.readFileSync(path.join(TRACKERS, t.slug, 'tracker.json'), 'utf8'));
      expect(TrackerConfigSchema.safeParse(cfg).success, t.slug).toBe(true);
    }
  });

  it('every active tracker the audit knows has topics; trackers created since are listed, not failed', () => {
    const missing = inputs.filter((t) => t.status === 'active' && !t.topics);
    const known = missing.filter((t) => audit?.trackers[t.slug]);
    expect(known.map((t) => t.slug)).toEqual([]);
    if (missing.length) console.warn(`topics pending (run scripts/ontology/assign-topics.ts): ${missing.map((t) => t.slug).join(', ')}`);
  });

  it('what is on disk matches the audit (written or declared)', () => {
    for (const t of inputs) {
      const entry = audit?.trackers[t.slug];
      if (!entry) continue;
      expect(t.topics, t.slug).toEqual(entry.decision === 'applied' ? entry.written : entry.declared);
      for (const c of entry.candidates) expect(TOPIC_IDS.has(c.topic), `${t.slug}: ${c.topic}`).toBe(true);
    }
  });

  // Trackers the topics pass has not decided yet: created by a bot (init,
  // heavy-scan draft, story queue) since assign-topics.ts last ran with the
  // decision model, which CI cannot reach. Their tags are a curation to-do,
  // listed rather than failed (main went red for this in #620 and #627).
  const pendingSlugs = new Set(inputs.filter((t) => !audit?.trackers[t.slug] && !t.topics).map((t) => t.slug));

  it('every tag used by two or more trackers is mapped or dropped by a rule (tags of trackers awaiting topics are listed)', () => {
    const unexplained = classifyTags(inputs, TOPICS).filter((e) => e.rule === 'unmapped');
    const pending = unexplained.filter((e) => e.trackers.some((s) => pendingSlugs.has(s)));
    if (pending.length) console.warn(`tags shared with trackers awaiting topics (run scripts/ontology/assign-topics.ts or add aliases): ${pending.map((e) => `${e.tag} (${e.trackers.join(', ')})`).join('; ')}`);
    expect(unexplained.filter((e) => !pending.includes(e)).map((e) => `${e.tag} (${e.trackers.join(', ')})`)).toEqual([]);
  });

  it('the audit records the decision for each of the free tags (trackers it has not seen are listed)', () => {
    const summary = audit!.tags.summary;
    expect(summary.mapped + summary.geography + summary.entity + summary['catch-all'] + summary.singleton + summary.unmapped).toBe(summary.distinct);
    // The trackers the tag section was computed over: every one it names,
    // plus every one the audit decided. A tracker added since is listed and
    // left out of the count; scripts/ontology/normalize-new-data.ts --write
    // (nightly) recounts the section with it. A tracker the audit has seen
    // whose tags changed, or a rule or vocabulary change, still fails.
    const seen = new Set([...Object.keys(audit!.trackers), ...Object.values(audit!.tags.mapping).flatMap((e) => e.trackers)]);
    const unseen = inputs.filter((t) => !seen.has(t.slug) && t.tags.some((x) => normalizeTag(x)));
    if (unseen.length) console.warn(`trackers missing from the topics audit's tag count (npx tsx scripts/ontology/normalize-new-data.ts --write): ${unseen.map((t) => t.slug).join(', ')}`);
    const counted = inputs.filter((t) => !unseen.includes(t));
    const total = counted.reduce((n, t) => n + new Set(t.tags.map(normalizeTag).filter(Boolean)).size, 0);
    expect(summary.uses, 'run npx tsx scripts/ontology/normalize-new-data.ts --write').toBe(total);
    expect(summarizeTags(classifyTags(counted, TOPICS)), 'run npx tsx scripts/ontology/normalize-new-data.ts --write').toEqual(summary);
  });
});
