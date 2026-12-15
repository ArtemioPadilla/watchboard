/**
 * topics.ts — map trackers onto the topic vocabulary (ontology plan ON-03).
 *
 * Pure: no I/O. The CLI is scripts/ontology/assign-topics.ts, the vocabulary
 * `ontology/topics.json` (schema in src/lib/ontology/topics.ts).
 *
 * ## How the vocabulary was derived (and how it is checked)
 *
 * Candidates came from the 729 free tags of tracker.json (626 used once) and
 * the ten tracker domains: normalise every tag (`normalizeTag`), count the
 * trackers using each form, then cluster the forms into themes. The list was
 * pruned to MAX_VOCABULARY by these hand-written rules, which
 * `classifyTags` re-applies to every tag so the audit shows where each of the
 * 729 went:
 *
 *  P1 Geography is not a topic. A tag naming a region, country or a
 *     sub-national place is dropped (`geography`): `region`, `country` and
 *     `geoPath` already carry it.
 *  P2 Named entities are not topics. People, parties, armed groups,
 *     agencies and programmes belong to the entity catalogue (ON-04). A tag
 *     that is always capitalised and signals no topic is dropped (`entity`);
 *     an entity that does signal one stays as an alias of it (`nato` →
 *     military-alliances, `icj` → international-justice).
 *  P3 Spellings merge: case, diacritics, separators, plurals and synonyms
 *     (`immigration` ≡ `migration`, `vaccination` ≡ `vaccines`).
 *  P4 A topic must be able to apply to at least two trackers; a narrower
 *     theme folds into its parent (`clinical-trials` → biomedicine, `fusion`
 *     → physics and clean-energy). The exception is a theme without which a
 *     tracker would have fewer than two fitting topics (`sport`).
 *  P5 Domains are not topics: `domain` already classifies at that level.
 *     Each topic lists the domains where it is expected, which only widens
 *     the shortlist below.
 *  P6 Catch-all tags (`governance`, `transition`, `technology`) are aliases,
 *     never topics of their own.
 *  P7 At most MAX_VOCABULARY topics; ids are kebab-case and never renamed.
 *
 * A tag used by one tracker that maps to nothing is `singleton` (too
 * specific to be a theme). A tag used by two or more that maps to nothing and
 * no rule explains is `unmapped`; tests fail on it, so a new frequent tag
 * forces a decision.
 *
 * ## How a tracker gets its topics
 *
 * 1. `shortlist`: topics whose aliases match a tag (3 points each) or a word
 *    sequence of name, description and search context (1 point each), plus
 *    1 point when the topic is expected in the tracker's domain. Topics with
 *    a tag or text hit come first by score; domain-only topics fill the list
 *    up to SHORTLIST_MIN; never more than SHORTLIST_MAX.
 * 2. The decision model answers one `noul` question per shortlisted topic
 *    (the CLI), giving the probability that the topic is one of the
 *    tracker's main subjects.
 * 3. `selectTopics`: keep p ≥ MIN_PROBABILITY, highest first, at most
 *    MAX_TOPICS_PER_TRACKER; if fewer than MIN_TOPICS_PER_TRACKER pass, fill
 *    with the next most probable ("top-k fill").
 *
 * Curation is automatic (owner decision O5): every decision, with its
 * probabilities and signals, lands in ontology/topics-audit.json; a person's
 * edit to `topics` is respected (`declared`); `--revert` removes what the
 * script wrote.
 */
import { createHash } from 'node:crypto';
import { appendProp, parseLocated, prop, removeProp, spliceOrStringify, type JsonNode, type TextEdit } from './json-splice';
import {
  MAX_TOPICS_PER_TRACKER,
  MIN_TOPICS_PER_TRACKER,
  normalizeTag,
  type Topic,
} from '../../src/lib/ontology/topics';
import { COUNTRY_ALIASES, COUNTRY_NAMES } from '../../src/lib/country-names';

export const MIN_PROBABILITY = 0.6;
export const SHORTLIST_MIN = 10;
export const SHORTLIST_MAX = 18;

/** Wording of the per-topic question. Part of the input hash: changing it re-asks every tracker. */
export const QUESTION_TEMPLATE = 'Is "{label}" one of the main subjects of this tracker? The topic covers: {definition}';
export const QUESTION_INSTRUCTIONS =
  'You classify news trackers by subject. A tracker follows one story, country or field over time. Answer yes only if the topic is central to what the tracker follows, not merely mentioned.';

export interface TrackerInput {
  slug: string;
  name: string;
  description: string;
  status: string;
  domain?: string;
  region?: string;
  country?: string;
  tags: string[];
  searchContext?: string;
  topics?: string[];
}

// ── Tag mapping (the rules P1–P7 applied to every tag) ──

/** Regions and sub-national places that are not countries (P1). */
const GEO_TERMS = [
  'africa', 'north-africa', 'horn-of-africa', 'great-lakes', 'sahel', 'mena', 'middle-east', 'levant', 'gulf',
  'caucasus', 'balkans', 'baltic-states', 'europe', 'british-isles', 'asia-pacific', 'east-asia', 'south-asia',
  'southeast-asia', 'central-asia', 'himalaya', 'latin-america', 'central-america', 'south-america',
  'north-america', 'western-hemisphere', 'peninsula', 'gaza', 'west-bank', 'south-lebanon', 'tibet',
  'puerto-rico', 'hong-kong', 'kashmir', 'darfur', 'tigray', 'amhara', 'oromia', 'ituri', 'north-kivu',
  'rakhine', 'donbas', 'mindanao', 'luzon', 'flores', 'papua', 'quebec', 'ontario', 'british-columbia',
  'northwest-territories', 'texas', 'jalisco', 'sinaloa', 'guerrero', 'chiapas', 'khyber-pakhtunkhwa', 'kp',
  'usa', 'us', 'united-states', 'uk', 'eu-27', 'holy-land', 'danube', 'strait-of-hormuz', 'red-sea',
  // Countries missing from country-names.ts (54 codes today).
  'canada', 'poland', 'romania', 'turkey', 'portugal', 'greece', 'italy', 'panama', 'kenya', 'eritrea',
  'rwanda', 'malaysia', 'nepal', 'cambodia', 'thailand', 'moldova', 'paraguay',
];

/** Catch-all tags that name no theme and are not an alias of one (P6). */
const CATCH_ALL = ['governance'];

/** Lower-case tags that name an entity rather than a theme (P2). */
const ENTITY_TERMS = ['pentagon', 'congress'];

export type TagRule = 'mapped' | 'geography' | 'entity' | 'catch-all' | 'singleton' | 'unmapped';

export interface TagEntry {
  /** Normalised form. */
  tag: string;
  /** Spellings seen in tracker.json, sorted. */
  forms: string[];
  /** Trackers using it, sorted. */
  trackers: string[];
  rule: TagRule;
  /** Topics whose aliases include it (rule `mapped`). */
  topics?: string[];
}

function geoSet(trackers: TrackerInput[]): Set<string> {
  const out = new Set<string>(GEO_TERMS);
  for (const name of Object.values(COUNTRY_NAMES)) out.add(normalizeTag(name));
  for (const list of Object.values(COUNTRY_ALIASES)) for (const name of list) out.add(normalizeTag(name));
  for (const t of trackers) {
    if (t.region) out.add(normalizeTag(t.region));
    if (t.country) out.add(normalizeTag(t.country));
  }
  return out;
}

/** Every distinct normalised tag, with the rule that decides its fate. Sorted by tag. */
export function classifyTags(trackers: TrackerInput[], topics: readonly Topic[]): TagEntry[] {
  const byTag = new Map<string, { forms: Set<string>; trackers: Set<string> }>();
  for (const t of trackers) {
    for (const form of t.tags) {
      const tag = normalizeTag(form);
      if (!tag) continue;
      const e = byTag.get(tag) ?? { forms: new Set(), trackers: new Set() };
      e.forms.add(form);
      e.trackers.add(t.slug);
      byTag.set(tag, e);
    }
  }
  const aliasIndex = new Map<string, string[]>();
  for (const topic of topics) for (const a of topic.aliases) aliasIndex.set(a, [...(aliasIndex.get(a) ?? []), topic.id]);
  const geo = geoSet(trackers);
  const entities = new Set(ENTITY_TERMS);
  const out: TagEntry[] = [];
  for (const [tag, e] of [...byTag].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    const forms = [...e.forms].sort();
    const base = { tag, forms, trackers: [...e.trackers].sort() };
    const mapped = aliasIndex.get(tag);
    if (mapped) out.push({ ...base, rule: 'mapped', topics: mapped });
    else if (geo.has(tag)) out.push({ ...base, rule: 'geography' });
    else if (entities.has(tag) || forms.every((f) => /[A-Z]/.test(f))) out.push({ ...base, rule: 'entity' });
    else if (CATCH_ALL.includes(tag)) out.push({ ...base, rule: 'catch-all' });
    else out.push({ ...base, rule: base.trackers.length > 1 ? 'unmapped' : 'singleton' });
  }
  return out;
}

export function summarizeTags(entries: TagEntry[]): Record<TagRule | 'distinct' | 'spellings' | 'uses', number> {
  const count = (r: TagRule) => entries.filter((e) => e.rule === r).length;
  return {
    distinct: entries.length,
    spellings: entries.reduce((n, e) => n + e.forms.length, 0),
    uses: entries.reduce((n, e) => n + e.trackers.length, 0),
    mapped: count('mapped'),
    geography: count('geography'),
    entity: count('entity'),
    'catch-all': count('catch-all'),
    singleton: count('singleton'),
    unmapped: count('unmapped'),
  };
}

// ── Shortlist ──

export interface Candidate {
  topic: string;
  score: number;
  /** Why it is on the list: `tag:<form>`, `text:<alias>`, `domain`. */
  signals: string[];
}

/**
 * Aliases too ambiguous to count when they appear in free text (they still
 * count as tags): English words (`who`, `ice`, `trap`, `court`), and
 * acronyms that collide with them.
 */
const TEXT_DENY = new Set([
  'who', 'ice', 'pan', 'fox', 'trap', 'army', 'king', 'wind', 'court', 'party', 'tech', 'grid', 'aid', 'gas',
  'fed', 'un', 'us', 'ev', 'loc', 'pla', 'saf', 'ola', 'g9', 'pri', 'prd', 'cob', 'dragon', 'launch', 'rocket',
  'campaign', 'trade', 'iter', 'native', 'royal', 'solid-state', 'intelligence',
]);

/** Whether an alias may match free text: not denied, and three letters or more (`ai` excepted). */
export function textAlias(alias: string): boolean {
  return !TEXT_DENY.has(alias) && (alias.length >= 3 || alias === 'ai');
}

/** " word word " form of free text, so an alias matches only whole words. */
function words(text: string): string {
  return ` ${normalizeTag(text).replace(/-/g, ' ')} `;
}

export function shortlist(t: TrackerInput, topics: readonly Topic[]): Candidate[] {
  const tags = new Map<string, string>();
  for (const form of t.tags) tags.set(normalizeTag(form), form);
  const text = words([t.name, t.description, t.searchContext ?? ''].join(' '));
  const scored = topics.map((topic, order) => {
    const signals: string[] = [];
    let score = 0;
    let hit = false;
    for (const a of topic.aliases) {
      if (tags.has(a)) {
        signals.push(`tag:${tags.get(a)}`);
        score += 3;
        hit = true;
      } else if (textAlias(a) && text.includes(` ${a.replace(/-/g, ' ')} `)) {
        signals.push(`text:${a}`);
        score += 1;
        hit = true;
      }
    }
    const domain = !!t.domain && (topic.domains as string[]).includes(t.domain);
    if (domain) {
      signals.push('domain');
      score += 1;
    }
    return { topic: topic.id, score, signals, hit, domain, order };
  });
  const byScore = (a: (typeof scored)[number], b: (typeof scored)[number]) => b.score - a.score || a.order - b.order;
  const hits = scored.filter((c) => c.hit).sort(byScore);
  const fill = scored.filter((c) => !c.hit && c.domain).sort(byScore);
  const list = [...hits.slice(0, SHORTLIST_MAX)];
  for (const c of fill) {
    if (list.length >= SHORTLIST_MIN) break;
    list.push(c);
  }
  return list.map(({ topic, score, signals }) => ({ topic, score, signals }));
}

// ── Decision ──

/** What the decision model is shown about a tracker. */
export function decisionState(t: TrackerInput): Record<string, string> {
  const state: Record<string, string> = { tracker: t.name, description: t.description };
  if (t.domain) state.domain = t.domain;
  if (t.tags.length) state.tags = t.tags.join(', ');
  if (t.searchContext) state['search context'] = t.searchContext.slice(0, 400);
  return state;
}

export function questionFor(topic: Topic): string {
  return `${QUESTION_INSTRUCTIONS} ${QUESTION_TEMPLATE.replace('{label}', topic.label.en).replace('{definition}', topic.definition)}`;
}

/**
 * Hash of everything a decision depends on: the state, the shortlisted
 * topics as worded, and the question. Same hash → the recorded
 * probabilities are reused and the model is not asked again.
 */
export function inputHash(state: Record<string, string>, candidates: Candidate[], topics: readonly Topic[]): string {
  const byId = new Map(topics.map((t) => [t.id, t]));
  const payload = JSON.stringify({
    state,
    questions: candidates.map((c) => [c.topic, questionFor(byId.get(c.topic)!)]),
  });
  return createHash('sha256').update(payload).digest('hex').slice(0, 16);
}

export type SelectRule = 'threshold' | 'threshold-capped' | 'top-k-fill';

/**
 * Keep the topics at or above MIN_PROBABILITY, most probable first, at most
 * MAX_TOPICS_PER_TRACKER; below MIN_TOPICS_PER_TRACKER, fill with the next
 * most probable. Ties keep the shortlist order.
 */
export function selectTopics(scored: Array<{ topic: string; p: number }>): { topics: string[]; rule: SelectRule } {
  const ordered = scored.map((s, i) => ({ ...s, i })).sort((a, b) => b.p - a.p || a.i - b.i);
  const passing = ordered.filter((s) => s.p >= MIN_PROBABILITY);
  if (passing.length >= MIN_TOPICS_PER_TRACKER) {
    const capped = passing.length > MAX_TOPICS_PER_TRACKER;
    return { topics: passing.slice(0, MAX_TOPICS_PER_TRACKER).map((s) => s.topic), rule: capped ? 'threshold-capped' : 'threshold' };
  }
  return { topics: ordered.slice(0, MIN_TOPICS_PER_TRACKER).map((s) => s.topic), rule: 'top-k-fill' };
}

// ── Audit and plan ──

export interface TrackerAudit {
  decision: 'applied' | 'declared';
  inputHash: string;
  /** Model checkpoint that produced the probabilities. */
  model: string;
  candidates: Array<{ topic: string; p: number; signals: string[] }>;
  selected: string[];
  rule: SelectRule;
  /** What the script wrote to tracker.json (absent when the decision is `declared`). */
  written?: string[];
  /** The topics a person set, kept as they are. */
  declared?: string[];
}

export interface TopicsAudit {
  version: 1;
  vocabulary: { version: number; topics: number };
  threshold: { minProbability: number; min: number; max: number; shortlistMin: number; shortlistMax: number };
  question: string;
  trackers: Record<string, TrackerAudit>;
  tags: { summary: ReturnType<typeof summarizeTags>; mapping: Record<string, Omit<TagEntry, 'tag'>> };
}

/**
 * The topics the script should leave in tracker.json. A tracker whose
 * current `topics` differ from what the script last wrote — or that has
 * topics the script never wrote — keeps them (`declared`).
 */
export function desiredTopics(
  current: string[] | undefined,
  previous: TrackerAudit | undefined,
  selected: string[],
): { decision: 'applied' | 'declared'; topics: string[] } {
  const owned = previous?.written;
  const has = current && current.length > 0;
  if (has && (!owned || JSON.stringify(owned) !== JSON.stringify(current))) return { decision: 'declared', topics: current! };
  return { decision: 'applied', topics: selected };
}

/** For `--revert`: drop `topics` where they are still what the script wrote. */
export function revertTopics(current: string[] | undefined, previous: TrackerAudit | undefined): string[] | undefined {
  if (!current || !previous?.written) return current;
  return JSON.stringify(previous.written) === JSON.stringify(current) ? [] : current;
}

// ── Splice into tracker.json ──

/** Keys after which `topics` is inserted, first present wins; otherwise it goes last. */
const INSERT_AFTER = ['tags', 'region', 'domain'];

function indentOf(text: string, keyStart: number): string {
  return text.slice(text.lastIndexOf('\n', keyStart) + 1, keyStart);
}

function renderArray(value: string[], indent: string): string {
  return JSON.stringify(value, null, 2).replace(/\n/g, `\n${indent}`);
}

function insertProp(text: string, root: JsonNode, value: string[]): TextEdit {
  if (root.kind !== 'object') throw new Error('topics: tracker.json is not an object');
  const anchor = INSERT_AFTER.map((k) => prop(root, k)).find(Boolean);
  if (!anchor) return appendProp(text, root, 'topics', value);
  const indent = indentOf(text, anchor.keyStart);
  return { start: anchor.value.end, end: anchor.value.end, text: `,\n${indent}"topics": ${renderArray(value, indent)}` };
}

/**
 * The tracker.json text with its top-level `topics` set (removed when
 * empty), every other byte untouched. Unchanged input when nothing differs,
 * so a second run writes nothing.
 */
export function spliceTopics(text: string, topics: string[]): string {
  const config = JSON.parse(text) as Record<string, unknown>;
  const before = (config.topics as string[] | undefined) ?? [];
  if (JSON.stringify(before) === JSON.stringify(topics)) return text;
  const root = parseLocated(text);
  const expected: Record<string, unknown> = { ...config };
  const edits: TextEdit[] = [];
  const existing = prop(root, 'topics');
  if (topics.length === 0) {
    delete expected.topics;
    const e = removeProp(text, root, 'topics');
    if (e) edits.push(e);
  } else {
    expected.topics = topics;
    if (existing) edits.push({ start: existing.value.start, end: existing.value.end, text: renderArray(topics, indentOf(text, existing.keyStart)) });
    else edits.push(insertProp(text, root, topics));
  }
  return spliceOrStringify(text, edits, expected).text;
}
