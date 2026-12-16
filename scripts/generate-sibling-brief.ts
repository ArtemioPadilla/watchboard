/**
 * Generates a sibling brief for cross-tracker awareness.
 * Each tracker gets context about related trackers to avoid event duplication.
 *
 * Relationships, in this order (the prompt lists them in the same order):
 * 1. Typed: tracker.json `related` (ontology ON-02, kept in step with shared
 *    articles by scripts/ontology/suggest-related.ts), with its relation,
 *    strongest graph evidence first (ontology ON-11)
 * 2. Graph: trackers without a typed link that tell the same happenings
 *    (ON-06) or share distinctive focus entities (ON-05), strongest first,
 *    at most MAX_GRAPH_SIBLINGS
 * 3. Manual: tracker.json ai.relatedTrackers, those with graph evidence first
 * 4. Auto: keyword overlap in ai.searchContext
 *
 * Each sibling carries the evidence it was picked on (`evidence[slug]`). The
 * graph is src/lib/ontology/graph.ts over the files under ontology/; without
 * it (missing files) the brief is the typed, manual and keyword lists alone.
 *
 * A slug that is not a built tracker (missing, or a draft) is dropped: four
 * `ai.relatedTrackers` entries pointed at trackers that never existed.
 */
import fs from 'fs';
import path from 'path';
import { pathToFileURL } from 'url';
import type { Graph } from '../src/lib/ontology/graph';
import { loadGraph } from '../src/lib/ontology/graph-node';

const trackersDir = 'trackers';
const outputPath = '/tmp/sibling-brief.json';

/**
 * What this script reads out of a tracker.json. `JSON.parse` hands back `any`,
 * which silently made `searchContext` any, the keyword list `Set<unknown>` and
 * the filter parameter an implicit any — two of the type baseline's entries.
 * Naming the fields it touches is both the fix and the documentation.
 */
export interface RawTrackerConfig {
  status?: string;
  name?: string;
  topic?: string;
  related?: Array<{ slug?: string; relation?: string }>;
  ai?: {
    searchContext?: string;
    relatedTrackers?: string[];
  };
}

/** Why a sibling is in the brief (ontology ON-11). */
export interface SiblingEvidence {
  /** Which list put it there: typed `related`, the graph, `ai.relatedTrackers`, or searchContext words. */
  via: 'related' | 'graph' | 'manual' | 'keywords';
  /** Articles both trackers cite (ontology/related-audit.json); typed links only, absent when nobody measured. */
  sharedArticles?: number;
  /** Happenings (ON-06) both trackers tell. */
  sharedHappenings?: number;
  /** Distinctive focus entities both trackers name most (English labels). */
  sharedEntities?: string[];
  /** searchContext words in common (keyword siblings). */
  sharedKeywords?: number;
}

export interface SiblingBriefEntry {
  topic: string;
  relatedSlugs: string[];
  /** Relation of each typed sibling (`related` in tracker.json), keyed by slug. */
  relations: Record<string, string>;
  /** The evidence behind each sibling, keyed by slug. */
  evidence: Record<string, SiblingEvidence>;
}

/** A tracker's focus: its most named entities, as scripts/ontology/ingest-context.ts counts them. */
export const FOCUS_TOP = 12;
export const FOCUS_MIN_EVENTS = 3;
/** An entity in the focus of more trackers than this ("United States") says nothing about a pair. */
export const MAX_ENTITY_FOCUS_TRACKERS = 8;
/** A graph sibling without a typed link needs a shared happening or this many shared focus entities. */
export const MIN_SHARED_ENTITIES = 3;
export const MAX_GRAPH_SIBLINGS = 4;

interface PairEvidence {
  sharedArticles?: number;
  sharedHappenings: number;
  sharedEntities: string[];
}

/** Evidence weight: shared articles, then happenings, then entities (one article ≈ one entity). */
const weight = (e: PairEvidence): number => (e.sharedArticles ?? 0) + 3 * e.sharedHappenings + e.sharedEntities.length;

/** Pair evidence from the graph: slug → other slug → evidence. */
export function graphEvidence(graph: Graph): Map<string, Map<string, PairEvidence>> {
  const focus = new Map<string, Map<string, string>>();
  const focusCount = new Map<string, number>();
  for (const [slug, t] of graph.trackers) {
    const ids = new Map(
      t.topEntities.filter((e) => e.events >= FOCUS_MIN_EVENTS).slice(0, FOCUS_TOP).map((e) => [e.id, e.label] as const),
    );
    focus.set(slug, ids);
    for (const id of ids.keys()) focusCount.set(id, (focusCount.get(id) ?? 0) + 1);
  }
  const out = new Map<string, Map<string, PairEvidence>>();
  const get = (a: string, b: string): PairEvidence => {
    let m = out.get(a);
    if (!m) out.set(a, (m = new Map()));
    let e = m.get(b);
    if (!e) m.set(b, (e = { sharedHappenings: 0, sharedEntities: [] }));
    return e;
  };
  for (const [slug, t] of graph.trackers) {
    for (const n of t.neighbours) if (n.evidence.sharedArticles != null) get(slug, n.slug).sharedArticles = n.evidence.sharedArticles;
    for (const h of t.happenings) for (const other of new Set(h.trackers)) if (other !== slug) get(slug, other).sharedHappenings++;
    const mine = focus.get(slug)!;
    for (const [other, theirs] of focus) {
      if (other === slug) continue;
      for (const [id, label] of mine) {
        if (theirs.has(id) && (focusCount.get(id) ?? 0) <= MAX_ENTITY_FOCUS_TRACKERS) get(slug, other).sharedEntities.push(label);
      }
    }
  }
  return out;
}


const STOP_WORDS = new Set(['that', 'this', 'with', 'from', 'have', 'been', 'were', 'they', 'their', 'about', 'would', 'could', 'should', 'which', 'there', 'where', 'when', 'what', 'will', 'into', 'also', 'than', 'them', 'then', 'some', 'other', 'more', 'between', 'including', 'during', 'after', 'before', 'since', 'under', 'over', 'such', 'each', 'through', 'most', 'same']);

/** Words of 4+ letters in searchContext, lowercased, without stop words. */
function keywordsOf(searchContext: string): Set<string> {
  return new Set(
    searchContext
      .toLowerCase()
      .replace(/[^a-z\s]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 4 && !STOP_WORDS.has(w)),
  );
}

/**
 * The brief for every non-draft tracker in `configs` (slug → parsed
 * tracker.json). `graph` (src/lib/ontology/graph.ts) ranks typed siblings by
 * evidence and adds graph siblings; without it the order is the files'.
 */
export function buildSiblingBrief(configs: Map<string, RawTrackerConfig>, graph?: Graph): Record<string, SiblingBriefEntry> {
  const built = [...configs].filter(([, c]) => c.status !== 'draft');
  const known = new Set(built.map(([slug]) => slug));
  const keywords = new Map(built.map(([slug, c]) => [slug, keywordsOf(c.ai?.searchContext || '')]));
  const pairs = graph ? graphEvidence(graph) : new Map<string, Map<string, PairEvidence>>();

  const brief: Record<string, SiblingBriefEntry> = {};
  for (const [slug, config] of built) {
    const related: string[] = [];
    const relations: Record<string, string> = {};
    const evidence: Record<string, SiblingEvidence> = {};
    const mineGraph = pairs.get(slug) ?? new Map<string, PairEvidence>();
    const graphFields = (other: string): Omit<SiblingEvidence, 'via'> => {
      const e = mineGraph.get(other);
      if (!e) return {};
      return {
        ...(e.sharedArticles != null ? { sharedArticles: e.sharedArticles } : {}),
        ...(e.sharedHappenings ? { sharedHappenings: e.sharedHappenings } : {}),
        ...(e.sharedEntities.length ? { sharedEntities: e.sharedEntities } : {}),
      };
    };
    const add = (other: string | undefined, ev: SiblingEvidence) => {
      if (!other || other === slug || !known.has(other) || related.includes(other)) return false;
      related.push(other);
      evidence[other] = ev;
      return true;
    };

    // 1. Typed links, strongest graph evidence first (file order on a tie).
    const typed = (config.related ?? []).filter((r) => r.slug && r.slug !== slug && known.has(r.slug));
    const order = new Map(typed.map((r, i) => [r.slug!, i]));
    const w = (s: string) => { const e = mineGraph.get(s); return e ? weight(e) : 0; };
    for (const r of [...typed].sort((a, b) => w(b.slug!) - w(a.slug!) || order.get(a.slug!)! - order.get(b.slug!)!)) {
      if (add(r.slug, { via: 'related', ...graphFields(r.slug!) }) && r.relation) relations[r.slug!] = r.relation;
    }

    // 2. Graph neighbours without a typed link.
    const graphOnly = [...mineGraph]
      .filter(([other, e]) => !related.includes(other) && known.has(other) && (e.sharedHappenings > 0 || e.sharedEntities.length >= MIN_SHARED_ENTITIES))
      .sort((a, b) => weight(b[1]) - weight(a[1]) || a[0].localeCompare(b[0]))
      .slice(0, MAX_GRAPH_SIBLINGS);
    for (const [other] of graphOnly) add(other, { via: 'graph', ...graphFields(other) });

    // 3. Manual, those with graph evidence first (file order on a tie).
    const manual = config.ai?.relatedTrackers ?? [];
    const manualOrder = new Map(manual.map((m, i) => [m, i]));
    for (const other of [...manual].sort((a, b) => w(b) - w(a) || manualOrder.get(a)! - manualOrder.get(b)!)) {
      add(other, { via: 'manual', ...graphFields(other) });
    }

    // 4. Auto-detect by keyword overlap (need 3+ shared keywords)
    const mine = keywords.get(slug)!;
    for (const [other] of built) {
      if (other === slug || related.includes(other)) continue;
      let overlap = 0;
      for (const kw of mine) if (keywords.get(other)!.has(kw)) overlap++;
      if (overlap >= 3) add(other, { via: 'keywords', sharedKeywords: overlap });
    }

    brief[slug] = {
      topic: config.topic || config.name || slug,
      relatedSlugs: related,
      relations,
      evidence,
    };
  }
  return brief;
}

function main(): void {
  const configs = new Map<string, RawTrackerConfig>();
  for (const slug of fs.readdirSync(trackersDir)) {
    const configPath = path.join(trackersDir, slug, 'tracker.json');
    if (!fs.existsSync(configPath)) continue;
    try {
      configs.set(slug, JSON.parse(fs.readFileSync(configPath, 'utf8')) as RawTrackerConfig);
    } catch {
      // Skip unparseable trackers
    }
  }

  let graph: Graph | undefined;
  try {
    graph = loadGraph(process.cwd()).graph;
  } catch (err) {
    console.warn(`::warning::sibling brief without the ontology graph (${(err as Error).message}): typed, manual and keyword siblings only`);
  }
  const brief = buildSiblingBrief(configs, graph);
  fs.writeFileSync(outputPath, JSON.stringify(brief, null, 2));

  for (const [slug, info] of Object.entries(brief)) {
    if (info.relatedSlugs.length > 0) {
      const list = info.relatedSlugs.map((s) => `${s} (${[info.relations[s], info.evidence[s]?.via].filter(Boolean).join(', ')})`);
      console.log(`${slug} → related to: ${list.join(', ')}`);
    }
  }
  console.log(`Sibling brief written to ${outputPath}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
