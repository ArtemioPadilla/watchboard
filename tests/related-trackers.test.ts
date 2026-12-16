/**
 * ON-02: typed tracker relations from shared articles
 * (scripts/lib/related-trackers.ts, scripts/ontology/suggest-related.ts),
 * the sibling brief that reads them, and the dashboard list.
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  articleKey,
  articlesOf,
  chooseRelation,
  countSharedArticles,
  planRelated,
  revertPlan,
  spliceRelated,
  MIN_SHARED_ARTICLES,
  type Overrides,
  type RelatedAudit,
  type TrackerFacts,
} from '../scripts/lib/related-trackers';
import { buildSiblingBrief, MAX_GRAPH_SIBLINGS, type RawTrackerConfig } from '../scripts/generate-sibling-brief';
import { buildGraph, type GraphInput } from '../src/lib/ontology/graph';
import { relatedLinks } from '../src/lib/related-links';
import { TrackerConfigSchema, type RelatedTracker, type TrackerConfig } from '../src/lib/tracker-config';

const TODAY = '2026-12-09';
const NO_OVERRIDES: Overrides = { version: 1, reject: [] };

describe('articleKey', () => {
  it('drops scheme, www, tracking parameters and the trailing slash', () => {
    const want = 'reuters.com/world/middle-east/iran-submits-proposal-2026-05-02';
    for (const url of [
      'https://www.reuters.com/world/middle-east/iran-submits-proposal-2026-05-02/',
      'http://reuters.com/world/middle-east/iran-submits-proposal-2026-05-02?utm_source=x&utm_medium=rss',
      'https://www.reuters.com/world/middle-east/iran-submits-proposal-2026-05-02#top',
    ]) {
      expect(articleKey(url), url).toBe(want);
    }
  });

  it('keeps query parameters that identify the article', () => {
    expect(articleKey('https://example.com/news/story?id=42&utm_campaign=a')).toBe('example.com/news/story?id=42');
  });

  it('rejects pages that are not one article', () => {
    for (const url of [
      'https://news.google.com/rss/articles/CBMiXmh0dHBzOi8vd3d3',
      'https://en.wikipedia.org/wiki/Gaza_war',
      'https://www.timesofisrael.com/liveblog-may-18-2026/',
      'https://www.aljazeera.com/news/live/2026/5/1/israel-iran-live',
      'https://www.reuters.com/',
      'https://www.bbc.com/news',
      'https://www.un.org/index.html',
      'not a url',
      undefined,
    ]) {
      expect(articleKey(url), String(url)).toBeNull();
    }
  });

  it('accepts a single long slug as an article', () => {
    expect(articleKey('https://example.com/iran-submits-14-point-proposal')).toBe('example.com/iran-submits-14-point-proposal');
  });

  it('articlesOf reads string and object sources and dedupes', () => {
    const set = articlesOf([
      { sources: [{ url: 'https://a.com/x/story-one' }, 'https://www.a.com/x/story-one/'] },
      { sources: [{ name: 'no url' }] },
      { title: 'no sources' },
    ]);
    expect([...set]).toEqual(['a.com/x/story-one']);
  });
});

describe('countSharedArticles', () => {
  const urls = (n: number, prefix = 'shared') => Array.from({ length: n }, (_, i) => `x.com/${prefix}/${i}`);

  it('counts distinct shared articles per pair, sorted, with coverage and examples', () => {
    const articles = new Map([
      ['b-tracker', new Set([...urls(6), ...urls(4, 'own-b')])],
      ['a-tracker', new Set([...urls(6), ...urls(2, 'ac')])],
      ['c-tracker', new Set([...urls(2, 'ac'), 'x.com/shared/0'])],
    ]);
    const pairs = countSharedArticles(articles, 1);
    expect(pairs.map((p) => [p.a, p.b, p.shared])).toEqual([
      ['a-tracker', 'b-tracker', 6],
      ['a-tracker', 'c-tracker', 3],
      ['b-tracker', 'c-tracker', 1],
    ]);
    expect(pairs[0].coverage).toBe(round(6 / 8));
    expect(pairs[0].examples).toHaveLength(3);
  });

  it('drops pairs below the minimum', () => {
    const articles = new Map([
      ['a', new Set(urls(2))],
      ['b', new Set(urls(2))],
    ]);
    expect(countSharedArticles(articles, 3)).toEqual([]);
  });
});

const round = (n: number) => Math.round(n * 1000) / 1000;

describe('chooseRelation', () => {
  const f = (slug: string, extra: Partial<TrackerFacts> = {}): TrackerFacts => ({ slug, startDate: '2020-01-01', ...extra });

  it('hub of a series lists members as components; members list the hub as context', () => {
    const hub = f('israel-palestine', { series: { id: 'ip', isHub: true }, domain: 'conflict' });
    const member = f('gaza-war', { series: { id: 'ip', order: 2 }, domain: 'conflict' });
    expect(chooseRelation(hub, member, TODAY)).toMatchObject({ inA: 'component', inB: 'context' });
    expect(chooseRelation(member, hub, TODAY)).toMatchObject({ inA: 'context', inB: 'component' });
  });

  it('predecessor/successor only with adjacent order and a dated hand-over', () => {
    const amlo = f('amlo', { series: { id: 'mx', order: 4 }, startDate: '2018-12-01', endDate: '2024-09-30' });
    const csp = f('sheinbaum', { series: { id: 'mx', order: 5 }, startDate: '2024-10-01' });
    expect(chooseRelation(amlo, csp, TODAY)).toMatchObject({ inA: 'successor', inB: 'predecessor' });
    expect(chooseRelation(csp, amlo, TODAY)).toMatchObject({ inA: 'predecessor', inB: 'successor' });
  });

  it('does not guess an order: no endDate, gap in order or overlap gives context', () => {
    const first = f('oct7', { series: { id: 'ip', order: 1 }, startDate: '2023-10-07' });
    const second = f('gaza', { series: { id: 'ip', order: 2 }, startDate: '2023-10-27' });
    expect(chooseRelation(first, second, TODAY)).toMatchObject({ inA: 'context', inB: 'context' });
    const ended = { ...first, endDate: '2023-10-30' }; // overlaps the next one's start
    expect(chooseRelation(ended, second, TODAY)).toMatchObject({ inA: 'context', inB: 'context' });
    const far = f('far', { series: { id: 'ip', order: 3 }, startDate: '2024-01-01' });
    expect(chooseRelation({ ...first, endDate: '2023-10-08' }, far, TODAY)).toMatchObject({ inA: 'context' });
  });

  it('parallel needs the same domain, overlapping dates and close starts', () => {
    const a = f('a', { domain: 'security', startDate: '2026-02-01' });
    const b = f('b', { domain: 'security', startDate: '2025-07-25' });
    expect(chooseRelation(a, b, TODAY)).toMatchObject({ inA: 'parallel', inB: 'parallel' });
    // A country history that started centuries earlier is context, not parallel.
    const country = f('mexico', { domain: 'security', startDate: '1325-03-13' });
    expect(chooseRelation(country, a, TODAY)).toMatchObject({ inA: 'context', inB: 'context' });
    // Different domain.
    expect(chooseRelation(a, { ...b, domain: 'governance' }, TODAY)).toMatchObject({ inA: 'context' });
    // Same domain, no overlap.
    expect(chooseRelation({ ...a, startDate: '2020-01-01', endDate: '2020-06-01' }, { ...b, startDate: '2020-09-01', endDate: '2021-01-01' }, TODAY))
      .toMatchObject({ inA: 'context' });
  });
});

describe('planRelated', () => {
  const facts = new Map<string, TrackerFacts>([
    ['a', { slug: 'a', startDate: '2026-01-01', domain: 'conflict' }],
    ['b', { slug: 'b', startDate: '2026-02-01', domain: 'conflict' }],
    ['c', { slug: 'c', startDate: '1900-01-01', domain: 'governance' }],
  ]);
  const pairs = [
    { a: 'a', b: 'b', shared: 9, coverage: 0.5, examples: [] },
    { a: 'a', b: 'c', shared: MIN_SHARED_ARTICLES, coverage: 0.1, examples: [] },
    { a: 'b', b: 'c', shared: MIN_SHARED_ARTICLES - 1, coverage: 0.1, examples: [] },
  ];
  const empty = () => new Map<string, RelatedTracker[]>([['a', []], ['b', []], ['c', []]]);
  const plan = (current = empty(), previous: RelatedAudit | null = null, overrides = NO_OVERRIDES) =>
    planRelated({ pairs, facts, current, previous, overrides, today: TODAY });

  it('applies pairs at the threshold on both sides and lists near misses', () => {
    const { audit, desired } = plan();
    expect(desired.get('a')).toEqual([{ slug: 'b', relation: 'parallel' }, { slug: 'c', relation: 'context' }]);
    expect(desired.get('b')).toEqual([{ slug: 'a', relation: 'parallel' }]);
    expect(desired.get('c')).toEqual([{ slug: 'a', relation: 'context' }]);
    expect(audit.pairs.map((p) => p.decision)).toEqual(['applied', 'applied']);
    expect(audit.nearMisses).toEqual([{ a: 'b', b: 'c', shared: MIN_SHARED_ARTICLES - 1 }]);
  });

  it('is a fixed point: planning again from its own output changes nothing', () => {
    const first = plan();
    const second = plan(first.desired, first.audit);
    expect(second.desired).toEqual(first.desired);
    expect(second.audit).toEqual(first.audit);
  });

  it('keeps what a person wrote and records the pair as declared', () => {
    const current = empty();
    current.set('a', [{ slug: 'b', relation: 'component' }]);
    current.set('b', [{ slug: 'a', relation: 'context' }]);
    const { audit, desired } = plan(current);
    expect(desired.get('a')![0]).toEqual({ slug: 'b', relation: 'component' });
    expect(desired.get('b')).toEqual([{ slug: 'a', relation: 'context' }]);
    expect(audit.pairs[0]).toMatchObject({ decision: 'declared', writes: [] });
  });

  it('treats an owned entry a person edited as theirs', () => {
    const first = plan();
    const edited = new Map(first.desired);
    edited.set('b', [{ slug: 'a', relation: 'successor' }]);
    const { desired } = plan(edited, first.audit);
    expect(desired.get('b')).toEqual([{ slug: 'a', relation: 'successor' }]);
  });

  it('removes owned entries for a pair that is rejected or no longer qualifies', () => {
    const first = plan();
    const rejected = planRelated({
      pairs, facts, current: first.desired, previous: first.audit, today: TODAY,
      overrides: { version: 1, reject: [{ a: 'b', b: 'a', reason: 'not the same story' }] },
    });
    expect(rejected.desired.get('a')).toEqual([{ slug: 'c', relation: 'context' }]);
    expect(rejected.desired.get('b')).toEqual([]);
    expect(rejected.audit.pairs[0]).toMatchObject({ decision: 'rejected', reason: 'override: not the same story' });

    const dropped = planRelated({ pairs: pairs.slice(1), facts, current: first.desired, previous: first.audit, overrides: NO_OVERRIDES, today: TODAY });
    expect(dropped.desired.get('b')).toEqual([]);
  });

  it('revertPlan removes exactly the owned entries', () => {
    const first = plan();
    const withHuman = new Map(first.desired);
    withHuman.set('c', [...first.desired.get('c')!, { slug: 'b', relation: 'context', label: 'by hand' }]);
    const reverted = revertPlan(withHuman, first.audit);
    expect(reverted.get('a')).toEqual([]);
    expect(reverted.get('c')).toEqual([{ slug: 'b', relation: 'context', label: 'by hand' }]);
  });
});

describe('spliceRelated', () => {
  const text = '{\n  "slug": "x",\n  "series": {\n    "id": "s",\n    "order": 1\n  },\n  "geoPath": ["US"],\n  "lat": 42.0\n}\n';
  const related: RelatedTracker[] = [{ slug: 'y', relation: 'context' }];

  it('inserts after series without touching any other byte', () => {
    const out = spliceRelated(text, related);
    expect(out).toBe('{\n  "slug": "x",\n  "series": {\n    "id": "s",\n    "order": 1\n  },\n  "related": [\n    {\n      "slug": "y",\n      "relation": "context"\n    }\n  ],\n  "geoPath": ["US"],\n  "lat": 42.0\n}\n');
  });

  it('is idempotent and replaces or removes an existing array', () => {
    const once = spliceRelated(text, related);
    expect(spliceRelated(once, related)).toBe(once);
    const replaced = spliceRelated(once, [{ slug: 'z', relation: 'parallel' }]);
    expect(JSON.parse(replaced).related).toEqual([{ slug: 'z', relation: 'parallel' }]);
    expect(replaced).toContain('"geoPath": ["US"]');
    expect(spliceRelated(once, [])).toBe(text);
  });
});

describe('the corpus', () => {
  const dir = path.join(process.cwd(), 'trackers');
  const configs = new Map<string, Record<string, any>>();
  for (const slug of fs.readdirSync(dir)) {
    const p = path.join(dir, slug, 'tracker.json');
    if (fs.existsSync(p)) configs.set(slug, JSON.parse(fs.readFileSync(p, 'utf8')));
  }

  it('every related entry points at another built tracker and the config validates', () => {
    const problems: string[] = [];
    for (const [slug, cfg] of configs) {
      if (!cfg.related) continue;
      if (!TrackerConfigSchema.safeParse(cfg).success) problems.push(`${slug}: schema`);
      const seen = new Set<string>();
      for (const r of cfg.related as RelatedTracker[]) {
        const target = configs.get(r.slug);
        if (r.slug === slug || !target || target.status === 'draft' || seen.has(r.slug)) problems.push(`${slug} -> ${r.slug}`);
        seen.add(r.slug);
      }
    }
    expect(problems).toEqual([]);
  });

  it('the audit lists every entry the script owns, and each is on disk', () => {
    const audit = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'ontology', 'related-audit.json'), 'utf8')) as RelatedAudit;
    expect(audit.pairs.length).toBeGreaterThan(0);
    for (const p of audit.pairs.filter((x) => x.decision === 'applied')) {
      expect(p.shared).toBeGreaterThanOrEqual(audit.threshold.minSharedArticles);
      for (const w of p.writes) {
        expect(configs.get(w.tracker)?.related, `${w.tracker} -> ${w.slug}`).toContainEqual({ slug: w.slug, relation: w.relation });
      }
    }
  });
});

describe('sibling brief', () => {
  it('lists typed related first with their relation, then ai.relatedTrackers, and drops unknown slugs', () => {
    const configs = new Map<string, RawTrackerConfig>([
      ['a', { name: 'A', related: [{ slug: 'c', relation: 'predecessor' }, { slug: 'ghost', relation: 'context' }], ai: { relatedTrackers: ['b', 'missing', 'c'] } }],
      ['b', { name: 'B' }],
      ['c', { name: 'C' }],
      ['d', { name: 'D', status: 'draft' }],
    ]);
    configs.get('a')!.ai!.relatedTrackers!.push('d');
    const brief = buildSiblingBrief(configs);
    expect(brief.a.relatedSlugs).toEqual(['c', 'b']);
    expect(brief.a.relations).toEqual({ c: 'predecessor' });
    expect(brief.d).toBeUndefined();
  });

  it('still adds keyword-overlap siblings', () => {
    const ctx = 'missile strikes refinery drones';
    const brief = buildSiblingBrief(new Map([
      ['a', { ai: { searchContext: ctx } }],
      ['b', { ai: { searchContext: ctx } }],
    ]));
    expect(brief.a.relatedSlugs).toEqual(['b']);
  });
});

describe('sibling brief from the ontology graph (ON-11)', () => {
  // me links to `weak` (1 shared article) and `strong` (9) in that order;
  // `twin` has no link but tells two happenings with me; `alike` shares three
  // focus entities; `manualFar` and `manualNear` are ai.relatedTrackers, the
  // second sharing one focus entity (too little for the graph list, enough to
  // go first among the manual ones); `draft` would qualify but is a draft.
  const slugs = ['me', 'weak', 'strong', 'twin', 'alike', 'manualFar', 'manualNear', 'draft'];
  const configs = new Map<string, RawTrackerConfig>(slugs.map((s) => [s, { name: s }]));
  configs.get('me')!.related = [{ slug: 'weak', relation: 'context' }, { slug: 'strong', relation: 'parallel' }];
  configs.get('me')!.ai = { relatedTrackers: ['manualFar', 'manualNear', 'ghost'] };
  configs.get('draft')!.status = 'draft';
  const ev = (n: number, ids: string[]) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`e${i}`, { entities: ids }]));
  const ents = ['QA', 'QB', 'QC'];
  const hp = (id: string, a: string, b: string) => ({
    id, date: '2026-12-01', title: id,
    members: [a, b].map((t) => ({ tracker: t, event: id, date: '2026-12-01', title: id })),
  });
  const input: GraphInput = {
    trackers: slugs.map((slug) => ({
      slug, name: slug, status: slug === 'draft' ? 'draft' : 'active',
      related: slug === 'me' ? configs.get('me')!.related as { slug: string; relation: string }[] : [],
    })),
    topics: [],
    entities: ents.map((id) => ({ id, kind: 'person', labels: { en: `Person ${id}` } })),
    eventEntities: { me: ev(5, ents), alike: ev(5, ents), manualNear: ev(5, ['QA']), draft: ev(5, ents) },
    happenings: [hp('hp_1', 'me', 'twin'), hp('hp_2', 'me', 'twin'), hp('hp_4', 'me', 'draft')],
    relatedEvidence: [{ a: 'me', b: 'weak', shared: 1 }, { a: 'me', b: 'strong', shared: 9 }],
  };
  const brief = buildSiblingBrief(configs, buildGraph(input));

  it('ranks typed links by evidence, then graph siblings, then manual (evidence first), and drops drafts and unknown slugs', () => {
    expect(brief.me.relatedSlugs).toEqual(['strong', 'weak', 'twin', 'alike', 'manualNear', 'manualFar']);
    expect(brief.me.relations).toEqual({ strong: 'parallel', weak: 'context' });
    expect(brief.draft).toBeUndefined();
  });

  it('carries the evidence each sibling was picked on', () => {
    expect(brief.me.evidence).toEqual({
      strong: { via: 'related', sharedArticles: 9 },
      weak: { via: 'related', sharedArticles: 1 },
      twin: { via: 'graph', sharedHappenings: 2 },
      alike: { via: 'graph', sharedEntities: ['Person QA', 'Person QB', 'Person QC'] },
      manualNear: { via: 'manual', sharedEntities: ['Person QA'] },
      manualFar: { via: 'manual' },
    });
  });

  it('keeps the shape the nightly prompt reads, and the old order without a graph', () => {
    const plain = buildSiblingBrief(configs);
    expect(plain.me.relatedSlugs).toEqual(['weak', 'strong', 'manualFar', 'manualNear']);
    for (const b of [brief, plain]) expect(Object.keys(b.me).sort()).toEqual(['evidence', 'relatedSlugs', 'relations', 'topic']);
  });

  it(`adds at most ${MAX_GRAPH_SIBLINGS} graph siblings`, () => {
    const many = ['n1', 'n2', 'n3', 'n4', 'n5', 'n6'];
    const cfg = new Map<string, RawTrackerConfig>(['hub', ...many].map((s) => [s, { name: s }]));
    const g = buildGraph({
      ...input,
      trackers: ['hub', ...many].map((slug) => ({ slug, name: slug, status: 'active' })),
      eventEntities: {},
      happenings: many.map((m, i) => hp(`hp_${i}`, 'hub', m)),
      relatedEvidence: [],
    });
    expect(buildSiblingBrief(cfg, g).hub.relatedSlugs).toHaveLength(MAX_GRAPH_SIBLINGS);
  });
});

describe('relatedLinks (dashboard)', () => {
  const t = (slug: string, extra: Partial<TrackerConfig> = {}) => ({ slug, name: slug.toUpperCase(), shortName: slug, status: 'active', ...extra }) as TrackerConfig;
  it('resolves names, drops drafts, unknown and self, orders by relation', () => {
    const all = [t('ctx'), t('prev'), t('draft', { status: 'draft' }), t('me')];
    const links = relatedLinks({
      slug: 'me',
      related: [
        { slug: 'ctx', relation: 'context' },
        { slug: 'draft', relation: 'parallel' },
        { slug: 'nope', relation: 'parallel' },
        { slug: 'me', relation: 'parallel' },
        { slug: 'prev', relation: 'predecessor' },
      ],
    }, all);
    expect(links).toEqual([
      { slug: 'prev', name: 'prev', relation: 'predecessor' },
      { slug: 'ctx', name: 'ctx', relation: 'context' },
    ]);
  });
});
