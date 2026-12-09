/**
 * Generates a sibling brief for cross-tracker awareness.
 * Each tracker gets context about related trackers to avoid event duplication.
 *
 * Relationships, in this order (the prompt lists them in the same order):
 * 1. Typed: tracker.json `related` (ontology ON-02, kept in step with shared
 *    articles by scripts/ontology/suggest-related.ts), with its relation
 * 2. Manual: tracker.json ai.relatedTrackers
 * 3. Auto: keyword overlap in ai.searchContext
 *
 * A slug that is not a built tracker (missing, or a draft) is dropped: four
 * `ai.relatedTrackers` entries pointed at trackers that never existed.
 */
import fs from 'fs';
import path from 'path';
import { pathToFileURL } from 'url';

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

export interface SiblingBriefEntry {
  topic: string;
  relatedSlugs: string[];
  /** Relation of each typed sibling (`related` in tracker.json), keyed by slug. */
  relations: Record<string, string>;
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

/** The brief for every non-draft tracker in `configs` (slug → parsed tracker.json). */
export function buildSiblingBrief(configs: Map<string, RawTrackerConfig>): Record<string, SiblingBriefEntry> {
  const built = [...configs].filter(([, c]) => c.status !== 'draft');
  const known = new Set(built.map(([slug]) => slug));
  const keywords = new Map(built.map(([slug, c]) => [slug, keywordsOf(c.ai?.searchContext || '')]));

  const brief: Record<string, SiblingBriefEntry> = {};
  for (const [slug, config] of built) {
    const related = new Set<string>();
    const relations: Record<string, string> = {};
    const add = (other: string | undefined) => {
      if (!other || other === slug || !known.has(other)) return false;
      related.add(other);
      return true;
    };
    for (const r of config.related ?? []) {
      if (add(r.slug) && r.relation) relations[r.slug!] = r.relation;
    }
    for (const other of config.ai?.relatedTrackers ?? []) add(other);

    // Auto-detect by keyword overlap (need 3+ shared keywords)
    const mine = keywords.get(slug)!;
    for (const [other] of built) {
      if (other === slug || related.has(other)) continue;
      let overlap = 0;
      for (const kw of mine) if (keywords.get(other)!.has(kw)) overlap++;
      if (overlap >= 3) add(other);
    }

    brief[slug] = {
      topic: config.topic || config.name || slug,
      relatedSlugs: [...related],
      relations,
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

  const brief = buildSiblingBrief(configs);
  fs.writeFileSync(outputPath, JSON.stringify(brief, null, 2));

  for (const [slug, info] of Object.entries(brief)) {
    if (info.relatedSlugs.length > 0) {
      const list = info.relatedSlugs.map((s) => (info.relations[s] ? `${s} (${info.relations[s]})` : s));
      console.log(`${slug} → related to: ${list.join(', ')}`);
    }
  }
  console.log(`Sibling brief written to ${outputPath}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
