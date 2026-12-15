/**
 * related-trackers.ts — typed tracker ↔ tracker relations from shared articles
 * (ontology plan ON-02, docs/specs/2026-12-ontologia-trackers-eventos.md).
 *
 * Two trackers that cite the same article are telling overlapping stories.
 * `countSharedArticles` measures that over every event source; `planRelated`
 * turns the pairs at or above `MIN_SHARED_ARTICLES` into `related` entries
 * with a relation chosen by fixed rules (`chooseRelation`), and
 * `spliceRelated` writes them into a tracker.json without reformatting it.
 *
 * The owner chose fully automatic curation (decision O5), so there is no
 * review queue: the rules are deliberately conservative (a predecessor or
 * successor only when an existing `series` and the dates both say so), every
 * decision lands in an audit file with its reason, a pair can be rejected
 * for good in an overrides file, and `--revert` removes everything the script
 * ever wrote.
 *
 * Direction: an entry `{ slug: X, relation: R }` in tracker T reads
 * "X is T's R" — in `sheinbaum-presidency`, `{ slug: 'amlo-presidency',
 * relation: 'predecessor' }`; in the hub `israel-palestine`,
 * `{ slug: 'gaza-war', relation: 'component' }`.
 *
 * Pure: no I/O. The CLI is scripts/ontology/suggest-related.ts.
 */
import { normalizeUrl } from './event-lint';
import { hostMatches, REFERENCE_HOSTS } from '../../src/lib/source-tiers';
import { appendProp, parseLocated, prop, removeProp, spliceOrStringify, type JsonNode, type TextEdit } from './json-splice';
import type { RelatedTracker } from '../../src/lib/tracker-config';

export type Relation = RelatedTracker['relation'];

/** Pairs sharing at least this many distinct articles get a relation. */
export const MIN_SHARED_ARTICLES = 5;
/** Pairs between this and MIN_SHARED_ARTICLES are listed in the audit as near misses, not applied. */
export const NEAR_MISS_MIN = 3;
/** Example URLs kept per pair in the audit. */
const EXAMPLES_PER_PAIR = 3;

// ── Which URLs count as a shared article ──

/**
 * Comparable key of a source URL that identifies one article, or null.
 *
 * `normalizeUrl` (event-lint) drops the scheme, `www.`/`m.`, the fragment,
 * tracking parameters (utm_*, fbclid…) and the trailing slash. On top of it,
 * pages that back many unrelated events are not articles and would pair
 * trackers that only share a habit: Google News redirect ids, wikis, live
 * blogs, home pages and section fronts (`reuters.com`, `un.org`,
 * `bbc.com/news`) and index pages. Measured on the corpus (2026-12-09),
 * counting those pairs `afghanistan-pakistan-war` with `sahel-insurgency`
 * through eleven home pages.
 */
export function articleKey(url: unknown): string | null {
  const n = normalizeUrl(url);
  if (!n) return null;
  const slash = n.indexOf('/');
  const host = slash < 0 ? n : n.slice(0, slash);
  const rest = slash < 0 ? '' : n.slice(slash);
  if (hostMatches(host, 'news.google.com')) return null;
  if (REFERENCE_HOSTS.some((d) => hostMatches(host, d))) return null;
  const path = rest.split('?')[0];
  if (/liveblog|live-blog|live-updates|live-news|\/live(\/|$)|\/en-direct(\/|$)/i.test(path)) return null;
  if (/\/index\.[a-z]+$/i.test(path)) return null;
  const segments = path.split('/').filter(Boolean);
  if (segments.length === 0) return null;
  // One short segment is a section front (`/world`, `/news`); one long one is an article slug.
  if (segments.length === 1 && segments[0].length < 25) return null;
  return n;
}

/** Article keys cited by a list of events (each with an optional `sources[].url`). */
export function articlesOf(events: unknown[]): Set<string> {
  const out = new Set<string>();
  for (const ev of events) {
    const sources = (ev as { sources?: unknown })?.sources;
    if (!Array.isArray(sources)) continue;
    for (const s of sources) {
      const k = articleKey(typeof s === 'string' ? s : (s as { url?: unknown })?.url);
      if (k) out.add(k);
    }
  }
  return out;
}

export interface SharedPair {
  /** Alphabetically first slug. */
  a: string;
  b: string;
  shared: number;
  /** shared / the smaller tracker's article count: how much of the smaller story the pair covers. */
  coverage: number;
  examples: string[];
}

/** Every pair of trackers citing at least `min` common articles, most shared first. */
export function countSharedArticles(articles: Map<string, Set<string>>, min = NEAR_MISS_MIN): SharedPair[] {
  const byUrl = new Map<string, string[]>();
  for (const slug of [...articles.keys()].sort()) {
    for (const url of articles.get(slug)!) {
      const list = byUrl.get(url);
      if (list) list.push(slug);
      else byUrl.set(url, [slug]);
    }
  }
  const pairs = new Map<string, { a: string; b: string; urls: string[] }>();
  for (const [url, slugs] of byUrl) {
    if (slugs.length < 2) continue;
    for (let i = 0; i < slugs.length; i++) {
      for (let j = i + 1; j < slugs.length; j++) {
        const key = `${slugs[i]}|${slugs[j]}`;
        const p = pairs.get(key) ?? { a: slugs[i], b: slugs[j], urls: [] };
        p.urls.push(url);
        pairs.set(key, p);
      }
    }
  }
  return [...pairs.values()]
    .filter((p) => p.urls.length >= min)
    .map((p) => ({
      a: p.a,
      b: p.b,
      shared: p.urls.length,
      coverage: round(p.urls.length / Math.min(articles.get(p.a)!.size, articles.get(p.b)!.size)),
      examples: [...p.urls].sort().slice(0, EXAMPLES_PER_PAIR),
    }))
    .sort((x, y) => y.shared - x.shared || x.a.localeCompare(y.a) || x.b.localeCompare(y.b));
}

const round = (n: number) => Math.round(n * 1000) / 1000;

// ── Choosing the relation ──

export interface TrackerFacts {
  slug: string;
  startDate: string;
  endDate?: string;
  domain?: string;
  series?: { id: string; order?: number; isHub?: boolean };
}

export interface RelationChoice {
  /** What `b` is to `a`: the entry written into a's tracker.json. */
  inA: Relation;
  /** What `a` is to `b`. */
  inB: Relation;
  reason: string;
}

/** Two same-domain trackers are `parallel` only if they started within this many days of each other. */
export const PARALLEL_START_WINDOW_DAYS = 365;

function daysBetween(x: string, y: string): number {
  const dx = Date.parse(`${x}T00:00:00Z`);
  const dy = Date.parse(`${y}T00:00:00Z`);
  if (Number.isNaN(dx) || Number.isNaN(dy)) return Infinity;
  return Math.round((dy - dx) / 86_400_000);
}

/** Date ranges overlap; a tracker without endDate runs until `today`. */
export function datesOverlap(x: TrackerFacts, y: TrackerFacts, today: string): boolean {
  const xEnd = x.endDate ?? today;
  const yEnd = y.endDate ?? today;
  return x.startDate <= yEnd && y.startDate <= xEnd;
}

/**
 * The relation between two trackers that share articles. First match wins:
 *
 * 1. Same `series`, one of them its hub → the hub lists the other as a
 *    `component`, the member lists the hub as `context`.
 * 2. Same `series`, adjacent `order`, and the earlier one has an `endDate`
 *    on or before the later one's `startDate` → `predecessor` / `successor`.
 *    Without both signals the script does not guess an order.
 * 3. Same `series` otherwise → `context` both ways.
 * 4. Same `domain`, overlapping dates and starts within
 *    `PARALLEL_START_WINDOW_DAYS` of each other → `parallel`: two stories of
 *    the same kind that began together. A country history that started
 *    centuries earlier only overlaps a presidency; it is its context.
 * 5. Anything else → `context`: they share sources, nothing more is known.
 *
 * `continuation` is never chosen: nothing in the configs can prove it.
 */
export function chooseRelation(a: TrackerFacts, b: TrackerFacts, today: string): RelationChoice {
  const sa = a.series;
  const sb = b.series;
  if (sa && sb && sa.id === sb.id) {
    if (sa.isHub && !sb.isHub) return { inA: 'component', inB: 'context', reason: `series ${sa.id}: ${a.slug} is the hub` };
    if (sb.isHub && !sa.isHub) return { inA: 'context', inB: 'component', reason: `series ${sa.id}: ${b.slug} is the hub` };
    if (typeof sa.order === 'number' && typeof sb.order === 'number' && Math.abs(sa.order - sb.order) === 1) {
      const [first, second] = sa.order < sb.order ? [a, b] : [b, a];
      if (first.endDate && first.endDate <= second.startDate) {
        const reason = `series ${sa.id}: order ${first.series!.order} ends ${first.endDate}, order ${second.series!.order} starts ${second.startDate}`;
        return first === a
          ? { inA: 'successor', inB: 'predecessor', reason }
          : { inA: 'predecessor', inB: 'successor', reason };
      }
    }
    return { inA: 'context', inB: 'context', reason: `series ${sa.id}: same series, no hub and no dated succession` };
  }
  const sameDomain = Boolean(a.domain) && a.domain === b.domain;
  const startGap = Math.abs(daysBetween(a.startDate, b.startDate));
  if (sameDomain && datesOverlap(a, b, today) && startGap <= PARALLEL_START_WINDOW_DAYS) {
    return { inA: 'parallel', inB: 'parallel', reason: `same domain (${a.domain}), overlapping dates, starts ${startGap} days apart` };
  }
  const why = !sameDomain
    ? `different domains (${a.domain ?? '—'} / ${b.domain ?? '—'})`
    : !datesOverlap(a, b, today)
      ? `same domain (${a.domain}) but dates do not overlap`
      : `same domain (${a.domain}) but starts ${startGap} days apart`;
  return { inA: 'context', inB: 'context', reason: `shared sources only; ${why}` };
}

// ── Planning: what each tracker.json should hold ──

export interface RelatedWrite {
  /** The tracker.json that holds the entry. */
  tracker: string;
  slug: string;
  relation: Relation;
}

export type PairDecision = 'applied' | 'declared' | 'rejected';

export interface AuditPair {
  a: string;
  b: string;
  shared: number;
  coverage: number;
  decision: PairDecision;
  reason: string;
  /** The entries the script owns for this pair (empty unless applied). */
  writes: RelatedWrite[];
  examples: string[];
}

export interface RelatedAudit {
  version: 1;
  generatedBy: string;
  method: string;
  threshold: { minSharedArticles: number; nearMissMin: number };
  pairs: AuditPair[];
  /** Pairs with NEAR_MISS_MIN..MIN_SHARED_ARTICLES-1 shared articles: shown, not applied. */
  nearMisses: Array<{ a: string; b: string; shared: number }>;
}

export interface Overrides {
  version: 1;
  /** Pairs never to relate automatically, in either order. */
  reject: Array<{ a: string; b: string; reason: string }>;
}

export const AUDIT_METHOD =
  'Distinct article URLs cited by both trackers (event partitions and timeline eras; scheme, www/m., tracking parameters and trailing slash dropped; Google News ids, wikis, live blogs, home pages and section fronts excluded). Relation by fixed rules: series hub -> component/context; series with adjacent order and dated succession -> predecessor/successor; same domain, overlapping dates and starts within 365 days -> parallel; otherwise context.';

/**
 * Decide every pair and the `related` entries the script owns.
 *
 * `current` is each tracker's `related` array as it is on disk; `previous`
 * is the last audit. An entry is the script's only if the last audit wrote
 * it and it is still on disk unchanged; anything else a person wrote (or
 * edited) is theirs: the script keeps it, does not add its own entry for that
 * side, and records the pair as `declared`.
 */
export function planRelated(input: {
  pairs: SharedPair[];
  facts: Map<string, TrackerFacts>;
  current: Map<string, RelatedTracker[]>;
  previous: RelatedAudit | null;
  overrides: Overrides;
  today: string;
}): { audit: RelatedAudit; desired: Map<string, RelatedTracker[]> } {
  const { pairs, facts, current, previous, overrides, today } = input;
  const owned = new Set<string>();
  for (const p of previous?.pairs ?? []) {
    for (const w of p.writes) {
      const onDisk = current.get(w.tracker)?.find((r) => r.slug === w.slug);
      if (onDisk && onDisk.relation === w.relation && !onDisk.label) owned.add(`${w.tracker}>${w.slug}`);
    }
  }
  const isOwned = (tracker: string, slug: string) => owned.has(`${tracker}>${slug}`);
  const rejected = new Map<string, string>();
  for (const r of overrides.reject) rejected.set([r.a, r.b].sort().join('|'), r.reason);

  // Start from what people wrote: every entry the script does not own.
  const desired = new Map<string, RelatedTracker[]>();
  for (const slug of facts.keys()) {
    desired.set(slug, (current.get(slug) ?? []).filter((r) => !isOwned(slug, r.slug)));
  }

  const auditPairs: AuditPair[] = [];
  const nearMisses: RelatedAudit['nearMisses'] = [];
  for (const pair of pairs) {
    const fa = facts.get(pair.a);
    const fb = facts.get(pair.b);
    if (!fa || !fb) continue;
    if (pair.shared < MIN_SHARED_ARTICLES) {
      nearMisses.push({ a: pair.a, b: pair.b, shared: pair.shared });
      continue;
    }
    const base = { a: pair.a, b: pair.b, shared: pair.shared, coverage: pair.coverage, examples: pair.examples };
    const rejectReason = rejected.get(`${pair.a}|${pair.b}`);
    if (rejectReason !== undefined) {
      auditPairs.push({ ...base, decision: 'rejected', reason: `override: ${rejectReason}`, writes: [] });
      continue;
    }
    const choice = chooseRelation(fa, fb, today);
    const writes: RelatedWrite[] = [];
    const declared: string[] = [];
    for (const [tracker, slug, relation] of [[pair.a, pair.b, choice.inA], [pair.b, pair.a, choice.inB]] as const) {
      const list = desired.get(tracker)!;
      const human = list.find((r) => r.slug === slug);
      if (human) {
        declared.push(`${tracker} declares ${slug} as ${human.relation}`);
        continue;
      }
      list.push({ slug, relation });
      writes.push({ tracker, slug, relation });
    }
    auditPairs.push({
      ...base,
      decision: writes.length ? 'applied' : 'declared',
      reason: declared.length ? `${choice.reason}; kept: ${declared.join('; ')}` : choice.reason,
      writes,
    });
  }

  // Owned entries keep a stable order after the human ones: by slug.
  for (const [slug, list] of desired) {
    const humans = list.filter((r) => !auditPairs.some((p) => p.writes.some((w) => w.tracker === slug && w.slug === r.slug)));
    const mine = list.filter((r) => !humans.includes(r)).sort((x, y) => x.slug.localeCompare(y.slug));
    desired.set(slug, [...humans, ...mine]);
  }

  return {
    audit: {
      version: 1,
      generatedBy: 'scripts/ontology/suggest-related.ts',
      method: AUDIT_METHOD,
      threshold: { minSharedArticles: MIN_SHARED_ARTICLES, nearMissMin: NEAR_MISS_MIN },
      pairs: auditPairs,
      nearMisses,
    },
    desired,
  };
}

/** The audit with every owned entry dropped: what `--revert` writes, and the plan it applies. */
export function revertPlan(current: Map<string, RelatedTracker[]>, previous: RelatedAudit | null): Map<string, RelatedTracker[]> {
  const out = new Map<string, RelatedTracker[]>();
  for (const [slug, list] of current) {
    const mine = new Set(
      (previous?.pairs ?? []).flatMap((p) => p.writes).filter((w) => w.tracker === slug).map((w) => `${w.slug}:${w.relation}`),
    );
    out.set(slug, list.filter((r) => r.label || !mine.has(`${r.slug}:${r.relation}`)));
  }
  return out;
}

// ── Writing tracker.json without reformatting it ──

/** Keys after which `related` is inserted, first present wins; otherwise it goes last. */
const INSERT_AFTER = ['series', 'tags', 'region', 'domain'];

function renderArray(value: RelatedTracker[], indent: string): string {
  return JSON.stringify(value, null, 2).replace(/\n/g, `\n${indent}`);
}

/**
 * The tracker.json text with its top-level `related` set to `related` (removed
 * when empty), every other byte untouched. Returns the input unchanged when
 * nothing differs, so a second run writes nothing.
 */
export function spliceRelated(text: string, related: RelatedTracker[]): string {
  const config = JSON.parse(text) as Record<string, unknown>;
  const before = (config.related as RelatedTracker[] | undefined) ?? [];
  if (JSON.stringify(before) === JSON.stringify(related)) return text;
  const root = parseLocated(text);
  const expected: Record<string, unknown> = { ...config };
  const edits: TextEdit[] = [];
  const existing = prop(root, 'related');
  if (related.length === 0) {
    delete expected.related;
    const e = removeProp(text, root, 'related');
    if (e) edits.push(e);
  } else {
    expected.related = related;
    if (existing) {
      edits.push({ start: existing.value.start, end: existing.value.end, text: renderArray(related, indentOf(text, existing.keyStart)) });
    } else {
      edits.push(insertProp(text, root, 'related', related));
    }
  }
  return spliceOrStringify(text, edits, expected).text;
}

function indentOf(text: string, keyStart: number): string {
  return text.slice(text.lastIndexOf('\n', keyStart) + 1, keyStart);
}

function insertProp(text: string, root: JsonNode, key: string, value: RelatedTracker[]): TextEdit {
  if (root.kind !== 'object') throw new Error('related-trackers: tracker.json is not an object');
  const anchor = INSERT_AFTER.map((k) => prop(root, k)).find(Boolean);
  if (!anchor) return appendProp(text, root, key, value);
  const indent = indentOf(text, anchor.keyStart);
  return { start: anchor.value.end, end: anchor.value.end, text: `,\n${indent}${JSON.stringify(key)}: ${renderArray(value, indent)}` };
}
