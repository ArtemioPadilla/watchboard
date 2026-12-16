/**
 * ontology/relations.ts — typed relations between events: `causes` and
 * `respondsTo` (ontology plan ON-12, docs/specs/2026-12-ontologia-trackers-eventos.md
 * §4 "Relaciones"; owner decision O5: automatic, thresholded, audited).
 *
 * Built offline and without a model, from what an event's own text says it
 * follows. The only signal is a cue and the clause after it:
 *  - title: "… after the Dangam strike", "… following X", "… in response to
 *    X", "Poland summons the ambassador over X", "EU condemns X";
 *  - detail: only the explicit response cues ("in response to", "in
 *    retaliation for", "responding to"), in any sentence.
 * The clause is matched against the events of the MAX_GAP_DAYS before, in
 * the same tracker (`title`, `detail`) or, for a title cue, in any other
 * tracker on a closer match (`title-cross`), and a relation is proposed only
 * when one earlier event is clearly the one named.
 *
 * Calibrated by hand (ontology/relations/sample-labelled.json, built with
 * scripts/ontology/build-relations.ts). Left out because they were wrong
 * too often:
 *  - "after"/"following" in a detail: mostly the previous step of a campaign
 *    or a dated backdrop (19 of 44 labelled proposals right; the kept rules,
 *    41 of 44);
 *  - "after" with a duration or a holiday ("two weeks after", "after Memorial
 *    Day"), or after talks, a meeting, a visit or a summit: time, not cause;
 *  - an earlier title that talks about the named fact instead of being it
 *    ("Iran blames friendly fire for the F-16 crash" is not the crash), or
 *    names it only in a later part of a roundup;
 *  - event types alone (an attack followed by a statement naming the same
 *    states): a war tracker has both every day; not used.
 *
 * Reading of a relation, as in the spec's table ("Suceso → Suceso"):
 *   { type: 'causes',     from: P, to: E }  P led to E        (E: "… after P")
 *   { type: 'respondsTo', from: E, to: P }  E is a reaction to P
 *
 * Pure: no I/O, no imports, so video/ and the social queue can run the same
 * rules on the newest events between two weekly refreshes.
 */

export const RELATION_TYPES = ['causes', 'respondsTo'] as const;
export type RelationType = (typeof RELATION_TYPES)[number];

/** The earlier event must fall within this many days before the later one. */
export const MAX_GAP_DAYS = 7;
/** Weighted share of the clause's words the earlier event's title must carry. */
export const MIN_SCORE = 0.6;
/** At least this many of the clause's words in common. */
export const MIN_COMMON = 2;
/** The best match must beat the second by this much, or the clause is ambiguous. */
export const MIN_MARGIN = 0.1;
/** A word is "rare" in a tracker when at most this many of its event titles use it… */
export const RARE_MIN_DF = 3;
/** …or at most this share of them. At least one shared word must be rare. */
export const RARE_SHARE = 0.01;
/** Two titles this alike tell one fact twice; that is a duplicate, not a relation. */
export const DUPLICATE_OVERLAP = 0.6;

export interface RelationEvent {
  tracker: string;
  id: string;
  /** YYYY-MM-DD; events without a day date take no part. */
  date: string | null;
  title: string;
}

export interface RelationEnd {
  tracker: string;
  event: string;
  date: string;
  title: string;
}

export interface EventRelation {
  type: RelationType;
  from: RelationEnd;
  to: RelationEnd;
  /** Where the cue was read: the later event's title (earlier event in the same tracker or, `title-cross`, another), or its detail. */
  source: 'title' | 'detail' | 'title-cross';
  /** The kind of cue: `response-cue` ("in response to", "in retaliation for") or `consequence-cue` ("after", "following"). */
  rule: 'response-cue' | 'consequence-cue';
  /** The cue as written in the later event's text. */
  cue: string;
  /** What the later event says it follows. */
  clause: string;
  /** Weighted share of the clause's words in the earlier title (0–1, 2 decimals). */
  score: number;
  /** Clause words found in the earlier title. */
  common: string[];
  /** Days from the earlier to the later event. */
  days: number;
}

/** One cue the rules looked at and did not turn into a relation. */
export interface RelationSkip {
  event: string;
  date: string;
  title: string;
  cue: string;
  clause: string;
  source: 'title' | 'detail';
  reason: string;
  /** The best earlier event, when there was one. */
  best?: { event: string; score: number; common: string[]; days: number };
  secondScore?: number;
}

export const eventKey = (e: { tracker: string; id: string }): string => `${e.tracker}/${e.id}`;
export const relationKey = (r: { type: string; from: { tracker: string; event: string }; to: { tracker: string; event: string } }): string =>
  `${r.type}|${r.from.tracker}/${r.from.event}|${r.to.tracker}/${r.to.event}`;

// ── Words ──

const STOPWORDS = new Set([
  'the', 'and', 'for', 'but', 'not', 'are', 'was', 'were', 'has', 'have', 'had', 'its', 'this', 'that', 'with', 'when',
  'while', 'from', 'into', 'onto', 'than', 'then', 'there', 'their', 'which', 'who', 'what', 'all', 'any', 'can', 'does',
  'did', 'only', 'also', 'still', 'out', 'off', 'over', 'under', 'per', 'via', 'because', 'after', 'before', 'yet', 'ever',
  'every', 'each', 'amid', 'says', 'said', 'say', 'new', 'more', 'than', 'his', 'her', 'him', 'they', 'them', 'will', 'would',
  'could', 'should', 'may', 'might', 'being', 'been', 'near', 'about', 'against', 'between', 'during', 'following', 'since',
  'first', 'last', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'one', 'day', 'week', 'reports',
  'report', 'reported', 'least', 'some', 'other', 'another', 'own', 'like', 'just', 'now', 'here', 'where', 'how', 'why',
]);

function stem(w: string): string {
  let s = w;
  if (s.length > 5 && s.endsWith('ing')) s = s.slice(0, -3);
  else if (s.length > 4 && s.endsWith('ed')) s = s.slice(0, -2);
  else if (s.length > 4 && s.endsWith('ies')) s = s.slice(0, -3) + 'y';
  else if (s.length > 3 && s.endsWith('s') && !s.endsWith('ss')) s = s.slice(0, -1);
  return s.replace(/(.)\1$/, '$1');
}

/** Significant words of a title, crudely stemmed; numbers and stopwords dropped. */
export function relationTokens(text: string): Set<string> {
  const out = new Set<string>();
  const folded = text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[`'’"‘“”]/g, '');
  for (const raw of folded.split(/[^a-z0-9-]+/)) {
    for (const part of raw.split('-')) {
      if (part.length < 3 || /^\d+$/.test(part) || STOPWORDS.has(part)) continue;
      out.add(stem(part));
    }
  }
  return out;
}

/** |A ∩ B| / min(|A|, |B|) over relationTokens. */
export function tokenOverlap(a: string, b: string): number {
  const A = relationTokens(a);
  const B = relationTokens(b);
  if (!A.size || !B.size) return 0;
  let n = 0;
  for (const w of A) if (B.has(w)) n++;
  return n / Math.min(A.size, B.size);
}

// ── Cues ──

const RESPONSE_CUE = /\b(in (?:direct )?response to|in retaliation (?:for|against)|in reprisal for|retaliation for|retaliating for|responding to)\s+/i;
const CONSEQUENCE_CUE = /\b(after|following|in the wake of|triggered by|prompted by|sparked by)\s+/i;
/** "X summons the ambassador over Y", "UK sanctions firms over Y": a deliberate act about Y (titles only). */
const OVER_CUE = /\b(over)\s+/i;
const OVER_VERBS = [
  'summon', 'ban', 'sanction', 'expel', 'protest', 'condemn', 'denounc', 'slam', 'recall', 'sue', 'suspend', 'warn',
  'apologi', 'resign', 'probe', 'investigat', 'charg', 'arrest', 'fine', 'criticiz', 'criticis', 'accus', 'threaten',
  'quit', 'boycott', 'downgrad', 'cut ties', 'sever', 'impeach', 'censur', 'reprimand', 'demand', 'vow', 'retaliat',
];
/** "Iran condemns the strike on Y": the object of a condemnation is what it responds to (titles only). */
const OBJECT_CUE = /\b(condemns?|condemned|denounces?|denounced|slams?|slammed|deplores?|deplored|mourns?|mourned)\s+/i;

/** The head ends in a duration or a negation: "two weeks after", "without responding to". */
const TEMPORAL_HEAD = /\b(?:\d+\+?|one|two|three|four|five|six|seven|eight|nine|ten|several|few|many|hours?|days?|weeks?|months?|years?|decades?|minutes?|shortly|just|soon|weekend|immediately|long|not|no|without|day \d+)\s*$/i;
/** The clause opens with a duration, a pronoun or a time phrase: "after 13 days", "after its …", "after the end of". */
const TEMPORAL_CLAUSE = /^(?:\d|one\b|two\b|three\b|four\b|five\b|six\b|seven\b|eight\b|nine\b|ten\b|several\b|a few\b|few\b|many\b|months\b|weeks\b|days\b|years\b|hours\b|nearly\b|almost\b|more than\b|over\b|decades?\b|a year\b|a month\b|a week\b|the end\b|end of\b|day \d|its\b|his\b|her\b|their\b|that\b|this\b|which\b|it\b|they\b|he\b|she\b|being\b|having\b|years?\b|initial\b|earlier\b|weeks?\b)/i;
/** A clause that names a moment, not a fact: "after Memorial Day", "after the holiday weekend". */
const NOT_A_FACT = /\b(?:week|weekend|recess|holiday|holidays|day|days|run|call|calls|speech|interview|break|season|year|month|christmas|ramadan|eid|memorial|thanksgiving|years|months|weeks)\s*$/i;
/**
 * A clause about a gathering anywhere in it ("after Ukraine talks in Abu
 * Dhabi", "ahead of the FIFA Council meeting"): what follows a meeting
 * mostly happens at it or merely after it.
 */
const GATHERING = /\b(?:talks|meeting|meetings|visit|visits|trip|tour|summit|session|hearing|conference|dialogue|negotiations)\b/i;
/** The later event continues a series ("strikes … for second night"): sequence, not cause. */
const CONTINUATION = /\bfor (?:a |the )?(?:second|third|fourth|fifth|another) (?:night|day|time|week|straight)\b/i;
/**
 * An earlier title whose head is talk about a fact (blame, denial, warning,
 * a search, an analysis) is not the fact the clause names, unless the clause
 * names that very act ("after India's rejection" ↔ "India rejects").
 */
const TALK_VERBS = ['blame', 'deny', 'denie', 'warn', 'urge', 'question', 'search', 'analysi', 'analyst', 'criticiz', 'criticis', 'condemn', 'accuse', 'hail', 'praise', 'threaten', 'vow', 'reject', 'mark', 'remember', 'commemorat', 'anniversar', 'document', 'recall', 'review', 'oppos', 'call'];
/** Verbs count only among the first words of each part of a title: "…, ministry says" is attribution. */
const VERB_WINDOW_WORDS = 6;
/** "Forced to halt": what happens to someone is caused, not chosen. */
const FORCED = /\b(?:forced|compelled) to\b/i;
/** Deliberate acts: a later event whose head does one of these responds to the cause. */
const RESPONSE_VERBS = [
  'send', 'activat', 'sign', 'introduc', 'propos', 'vote',
  'condemn', 'denounc', 'retaliat', 'respond', 'react', 'vow', 'warn', 'demand', 'urge', 'call', 'summon', 'expel', 'recall',
  'sanction', 'suspend', 'ban', 'protest', 'accus', 'blame', 'reject', 'deny', 'denie', 'order', 'launch', 'file', 'sue',
  'impos', 'halt', 'withdraw', 'evacuat', 'arrest', 'charg', 'announc', 'pledg', 'promis', 'tighten', 'step up', 'boost',
  'deploy', 'mobiliz', 'mobilis', 'convene', 'authoriz', 'authoris', 'revis', 'reaffirm', 'complain', 'press', 'seek', 'ask',
  'tell', 'appeal', 'honor', 'honour', 'rally', 'pull', 'cancel', 'postpon', 'close', 'shut', 'freez', 'cut', 'raise',
  'grant', 'grounds', 'ground', 'push', 'move', 'begin', 'start', 'divert', 'register', 'widen', 'resign', 'heighten',
];

/** Parts of a title (split at dashes, semicolons and colons), each cut to its first words. */
export function titleParts(title: string, words = VERB_WINDOW_WORDS): string[] {
  return title
    .split(/ — | – | -- |; |: /)
    .map((p) => p.trim().split(/\s+/).slice(0, words).join(' '))
    .filter(Boolean);
}

const hasStem = (text: string, stems: string[]): boolean => {
  const t = text.toLowerCase();
  return stems.some((s) => new RegExp(`\\b${s.replace(/ /g, '\\s+')}`).test(t));
};

export interface CueSplit {
  head: string;
  cue: string;
  clause: string;
  rule: EventRelation['rule'];
}

/** The first cue of a title, the words before it and the clause after it (to the end of that phrase). */
export function splitCue(title: string, forms: 'title' | 'detail' = 'title'): CueSplit | null {
  const r = RESPONSE_CUE.exec(title);
  const c = forms === 'title' ? CONSEQUENCE_CUE.exec(title) : null;
  let m = r && (!c || r.index <= c.index) ? r : c;
  let rule: CueSplit['rule'] = m === r ? 'response-cue' : 'consequence-cue';
  if (!m && forms === 'title') {
    const o = OVER_CUE.exec(title);
    // The deliberate act must be in the same part of the title as "over".
    const before = o ? title.slice(0, o.index).split(/ — | – | -- |; |: /).pop() ?? '' : '';
    if (o && hasStem(before, OVER_VERBS)) m = o;
    else m = OBJECT_CUE.exec(title);
    rule = 'response-cue';
  }
  if (!m) return null;
  const clause = title
    .slice(m.index + m[0].length)
    .split(/[;:|]| — | – | -- | - |, (?=[A-Z])|\. /)[0]
    .replace(/[,.'"’”)\]]+$/, '')
    .trim();
  return { head: title.slice(0, m.index).trim(), cue: m[1], clause, rule };
}

/** Why a cue says nothing about cause, or null when it may. */
export function cueProblem(s: CueSplit): string | null {
  if (TEMPORAL_HEAD.test(s.head)) return 'duration or negation before the cue';
  if (!s.clause) return 'empty clause';
  if (TEMPORAL_CLAUSE.test(s.clause)) return 'the clause is a duration, a pronoun or a time phrase';
  if (s.rule === 'consequence-cue' && NOT_A_FACT.test(s.clause)) return 'the clause names a moment (holiday, season, a day), not a fact';
  if (GATHERING.test(s.clause)) return 'the clause names a gathering (talks, meeting, visit, summit)';
  if (relationTokens(s.clause).size < MIN_COMMON) return 'clause too short to match';
  return null;
}

/** respondsTo for an explicit response cue or a deliberate act; causes otherwise. */
export function relationTypeOf(s: CueSplit): RelationType {
  if (s.rule === 'response-cue') return 'respondsTo';
  const parts = titleParts(s.head);
  if (parts.some((p) => FORCED.test(p))) return 'causes';
  return parts.some((p) => hasStem(p, RESPONSE_VERBS)) ? 'respondsTo' : 'causes';
}

// ── Matching ──

const dayNum = (d: string): number => Math.round(Date.parse(`${d}T00:00:00Z`) / 864e5);
const round2 = (x: number): number => Math.round(x * 100) / 100;

/**
 * Where the cue was read and how strict the match must be. The title is the
 * strongest statement an event makes about what it follows; the detail's
 * opening sentences come second; an earlier event of another tracker is
 * accepted only from a title cue and on a closer match.
 */
export interface RuleSpec {
  rule: EventRelation['source'];
  minScore: number;
  minCommon: number;
}
export const RULES: Record<EventRelation['source'], RuleSpec> = {
  title: { rule: 'title', minScore: MIN_SCORE, minCommon: MIN_COMMON },
  detail: { rule: 'detail', minScore: 0.7, minCommon: 3 },
  'title-cross': { rule: 'title-cross', minScore: 0.7, minCommon: 2 },
};
/** In the whole corpus a word is rare when at most this many titles use it (cross-tracker matches). */
export const RARE_GLOBAL_DF = 20;

export interface ProposeOptions {
  /** Keys `${later}|${earlier}` (event keys) rejected for good (ontology/relations/overrides.json). */
  rejected?: Set<string>;
  /** Only propose relations whose later event is on or after this date (the earlier one may be older). */
  since?: string;
}

export interface ProposeResult {
  relations: EventRelation[];
  skipped: RelationSkip[];
}

type Dated = RelationEvent & { date: string; detail?: string };

interface Indexed {
  e: Dated;
  day: number;
  /** Tokens of the title before its own cue: what the event itself did. */
  head: Set<string>;
  /** Tokens of the first part of the title (before a dash or semicolon, after a "Day N:" label). */
  lead: Set<string>;
  /** Tokens of the whole title. */
  all: Set<string>;
}

const overlapOf = (A: Set<string>, B: Set<string>): number => {
  if (!A.size || !B.size) return 0;
  let n = 0;
  for (const w of A) if (B.has(w)) n++;
  return n / Math.min(A.size, B.size);
};

/** The title's first part: a roundup's later parts are other facts. */
export function leadPart(title: string): string {
  const parts = title.split(/ — | – | -- |; /).map((p) => p.trim()).filter(Boolean);
  const first = parts[0] ?? title;
  // "Day 963: IDF Kills …", "Day 58: Fractura Total Day 10 — …": a label, not the fact.
  return first.replace(/^(?:day|t-|week)\s*[\w/.-]*\s*:\s*/i, '');
}

interface Scored {
  p: Indexed;
  score: number;
  common: string[];
  rare: number;
  days: number;
}

/** Sentences of a detail. */
export function detailSentences(detail: string | undefined): string[] {
  if (!detail) return [];
  return detail.split(/(?<=[.!?])\s+(?=[A-Z"“])/);
}

function talksAbout(pTitle: string, clause: Set<string>): boolean {
  const s = splitCue(pTitle);
  const talks = hasStem(leadPart(s ? s.head : pTitle).split(/\s+/).slice(0, VERB_WINDOW_WORDS).join(' '), TALK_VERBS);
  return talks && !TALK_VERBS.some((v) => [...clause].some((w) => w.startsWith(v)));
}

/**
 * Propose relations over a corpus. Word rarity is measured over all the
 * events passed (per tracker for same-tracker matches, over every tracker for
 * cross-tracker ones), so pass the whole history even with `since`.
 */
export function proposeRelations(events: Array<RelationEvent & { detail?: string }>, opts: ProposeOptions = {}): ProposeResult {
  const seen = new Set<string>();
  const all: Array<RelationEvent & { detail?: string }> = [];
  for (const e of events) {
    const k = eventKey(e);
    if (seen.has(k)) continue;
    seen.add(k);
    all.push(e);
  }
  const dfTracker = new Map<string, Map<string, number>>();
  const dfGlobal = new Map<string, number>();
  const sizes = new Map<string, number>();
  for (const e of all) {
    let m = dfTracker.get(e.tracker);
    if (!m) dfTracker.set(e.tracker, (m = new Map()));
    sizes.set(e.tracker, (sizes.get(e.tracker) ?? 0) + 1);
    for (const w of relationTokens(e.title)) {
      m.set(w, (m.get(w) ?? 0) + 1);
      dfGlobal.set(w, (dfGlobal.get(w) ?? 0) + 1);
    }
  }
  const indexed: Indexed[] = all
    .filter((e): e is Dated => typeof e.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(e.date))
    .sort((a, b) => a.date.localeCompare(b.date) || a.tracker.localeCompare(b.tracker) || a.id.localeCompare(b.id))
    .map((e) => {
      const s = splitCue(e.title);
      return { e, day: dayNum(e.date), head: relationTokens(s ? s.head : e.title), lead: relationTokens(leadPart(e.title)), all: relationTokens(e.title) };
    });
  const byDay = new Map<number, Indexed[]>();
  for (const x of indexed) {
    const l = byDay.get(x.day) ?? [];
    l.push(x);
    byDay.set(x.day, l);
  }
  const window = (x: Indexed): Indexed[] => {
    const out: Indexed[] = [];
    for (let d = x.day - MAX_GAP_DAYS; d <= x.day; d++) for (const p of byDay.get(d) ?? []) if (p !== x) out.push(p);
    return out;
  };

  const relations: EventRelation[] = [];
  const skipped: RelationSkip[] = [];
  for (const x of indexed) {
    const e = x.e;
    if (opts.since && e.date < opts.since) continue;
    const sources: Array<{ split: CueSplit; source: 'title' | 'detail' }> = [];
    const ts = splitCue(e.title);
    if (ts) sources.push({ split: ts, source: 'title' });
    for (const sent of detailSentences(e.detail)) {
      const ds = splitCue(sent, 'detail');
      if (ds) sources.push({ split: ds, source: 'detail' });
    }
    if (!sources.length) continue;
    if (CONTINUATION.test(e.title)) {
      skipped.push({ event: eventKey(e), date: e.date, title: e.title, cue: sources[0].split.cue, clause: sources[0].split.clause, source: sources[0].source, reason: 'the event continues a series ("for a second night"): sequence, not cause' });
      continue;
    }
    const near = window(x).filter((p) => p.e.title !== e.title && overlapOf(p.all, x.all) < DUPLICATE_OVERLAP);
    let found: EventRelation | null = null;
    let firstSkip: RelationSkip | null = null;
    for (const { split, source } of sources) {
      const base = { event: eventKey(e), date: e.date, title: e.title, cue: split.cue, clause: split.clause, source };
      const problem = cueProblem(split);
      if (problem) {
        firstSkip ??= { ...base, reason: problem };
        continue;
      }
      const clause = relationTokens(split.clause);
      const attempts: Array<{ spec: RuleSpec; pool: Indexed[]; df: Map<string, number>; n: number; rareMax: number }> = [];
      const dfT = dfTracker.get(e.tracker)!;
      const nT = sizes.get(e.tracker)!;
      attempts.push({
        spec: RULES[source],
        pool: near.filter((p) => p.e.tracker === e.tracker),
        df: dfT,
        n: nT,
        rareMax: Math.max(RARE_MIN_DF, Math.floor(nT * RARE_SHARE)),
      });
      if (source === 'title') {
        attempts.push({ spec: RULES['title-cross'], pool: near.filter((p) => p.e.tracker !== e.tracker), df: dfGlobal, n: all.length, rareMax: RARE_GLOBAL_DF });
      }
      for (const a of attempts) {
        const weight = (w: string) => Math.log((a.n + 1) / ((a.df.get(w) ?? 0) + 1));
        const total = [...clause].reduce((acc, w) => acc + weight(w), 0) || 1;
        const scored: Scored[] = [];
        for (const p of a.pool) {
          const common = [...clause].filter((w) => p.head.has(w));
          if (!common.length) continue;
          const matched = common.reduce((acc, w) => acc + weight(w), 0);
          // Most of the match must sit in the earlier title's first part: a
          // roundup that mentions the fact in its third clause is not the fact.
          const inLead = common.filter((w) => p.lead.has(w)).reduce((acc, w) => acc + weight(w), 0);
          if (inLead < matched / 2) continue;
          const score = matched / total;
          scored.push({ p, score, common, rare: common.filter((w) => (a.df.get(w) ?? 0) <= a.rareMax).length, days: x.day - p.day });
        }
        scored.sort((u, v) => v.score - u.score || u.days - v.days || eventKey(u.p.e).localeCompare(eventKey(v.p.e)));
        const best = scored[0];
        // Another tracker telling the same fact is not a rival reading of the clause.
        const second = best ? scored.slice(1).find((s) => overlapOf(s.p.all, best.p.all) < DUPLICATE_OVERLAP) : undefined;
        const why = verdict(best, second, a.spec, clause);
        if (why) {
          firstSkip ??= {
            ...base,
            reason: `${a.spec.rule}: ${why}`,
            ...(best ? { best: { event: eventKey(best.p.e), score: round2(best.score), common: best.common, days: best.days } } : {}),
            ...(second ? { secondScore: round2(second.score) } : {}),
          };
          continue;
        }
        const later: RelationEnd = { tracker: e.tracker, event: e.id, date: e.date, title: e.title };
        const earlier: RelationEnd = { tracker: best!.p.e.tracker, event: best!.p.e.id, date: best!.p.e.date, title: best!.p.e.title };
        if (opts.rejected?.has(`${eventKey(e)}|${eventKey(best!.p.e)}`)) {
          // The decisive reason: a pair the rules accept and a person rejected.
          firstSkip = { ...base, reason: 'rejected in ontology/relations/overrides.json' };
          continue;
        }
        const type = source === 'title' ? relationTypeOf(split) : relationTypeOf({ ...split, head: e.title });
        found = {
          type,
          ...(type === 'causes' ? { from: earlier, to: later } : { from: later, to: earlier }),
          source: a.spec.rule,
          rule: split.rule,
          cue: split.cue,
          clause: split.clause,
          score: round2(best!.score),
          common: best!.common,
          days: best!.days,
        };
        break;
      }
      if (found) break;
    }
    if (found) relations.push(found);
    else if (firstSkip) skipped.push(firstSkip);
  }
  relations.sort((a, b) => laterOf(a).date.localeCompare(laterOf(b).date) || relationKey(a).localeCompare(relationKey(b)));
  return { relations, skipped };
}

function verdict(best: Scored | undefined, second: Scored | undefined, spec: RuleSpec, clause: Set<string>): string | null {
  if (!best) return `no earlier event within ${MAX_GAP_DAYS} days shares a word with the clause`;
  if (best.common.length < spec.minCommon) return `fewer than ${spec.minCommon} clause words in the best earlier title`;
  if (best.score < spec.minScore) return `best weighted overlap ${round2(best.score)} < ${spec.minScore}`;
  if (best.rare < 1) return 'no rare word in common: only words used all the time';
  if (second && second.score > best.score - MIN_MARGIN) return `ambiguous: second-best ${round2(second.score)} within ${MIN_MARGIN} of ${round2(best.score)}`;
  if (talksAbout(best.p.e.title, clause)) return 'the earlier title talks about the fact (blames, denies, warns, searches…) instead of being it';
  return null;
}

/** The later end of a relation (the event whose text named the other). */
export function laterOf(r: Pick<EventRelation, 'type' | 'from' | 'to'>): RelationEnd {
  return r.type === 'causes' ? r.to : r.from;
}

/** The earlier end of a relation. */
export function earlierOf(r: Pick<EventRelation, 'type' | 'from' | 'to'>): RelationEnd {
  return r.type === 'causes' ? r.from : r.to;
}
