/**
 * happenings.ts — group local events of different trackers that tell the
 * same fact into one happening (ontology plan ON-06, §6.3). Pure.
 *
 * Signal 1 (candidate): the two events cite the same article
 * (`articleKey` of scripts/lib/related-trackers.ts) and fall within
 * WINDOW_DAYS of each other. Signal 2 (confirmation): their titles say the
 * same thing (`titleOverlap` of scripts/lib/self-review.ts, the measure the
 * self-review dedupe uses), with the entities named in both titles as the
 * tie-breaker in the middle band. A pair with only the first signal is not
 * grouped: it goes to the audit. Measured on the corpus, most single-signal
 * pairs are distinct facts that cite one roundup (a UN daily update, an
 * ISW assessment), which is why the title must agree.
 *
 * Title-only pairs (2026-12-19 audit, step 6 item 6): grouping stopped
 * almost entirely after September (59, 3, 1, 0 happenings a month) because
 * overlapping trackers rarely cite the same URL for the same fact. Two
 * trackers that declare each other related (`related` or
 * `ai.relatedTrackers`, both directions) are allowed rule 1 alone — titles
 * agree at overlap >= 0.6 with >= 3 common words, within TITLE_ONLY_MAX_DAYS
 * — without a shared article (`titleOnlyPairs`). The weaker bands still
 * need the article.
 *
 * Pairs a person read (ontology/happenings/pairs-read.json, 2026-12-22):
 * no threshold on titles and details separates the pairs that tell one fact
 * from the ones that share an article and tell two (240 read: at any cut
 * that adds 40 pairs, one in twenty is wrong), so the read ones are decided
 * by what was read and the rest stay ungrouped. `estimatedCoverage` says
 * what share of the same-fact pairs is grouped.
 *
 * Clustering is union-find over confirmed pairs, strongest first, refusing
 * a merge that would put two events of one tracker in a happening or
 * stretch it beyond WINDOW_DAYS.
 */
import crypto from 'node:crypto';
import { articleKey } from '../../lib/related-trackers';
import { titleOverlap, titleTokens } from '../../lib/self-review';

export const WINDOW_DAYS = 2;
/** An article cited by more events than this is a roundup, not one fact's source. */
export const MAX_EVENTS_PER_ARTICLE = 6;
/**
 * Confirmation bands, strongest first: minimum title overlap, minimum common
 * significant title words, whether a shared title actor is needed, whether
 * the two events must carry the same date. Calibrated by hand on the
 * corpus (2026-12-14): the weaker bands grouped a reaction with the event
 * it reacts to, or two strikes of consecutive days, unless held to one day.
 */
export const CONFIRM_RULES: { overlap: number; common: number; entity: boolean; sameDay: boolean }[] = [
  { overlap: 0.6, common: 3, entity: false, sameDay: false },
  { overlap: 0.5, common: 4, entity: false, sameDay: true },
  { overlap: 0.4, common: 4, entity: true, sameDay: true },
];

export interface HpEvent {
  tracker: string;
  id: string;
  date: string | null;
  title: string;
  /** Read only by `textAgreement`. */
  detail?: string;
  sources: { url?: string; name?: string; tier?: number }[];
  /** Actors named in the title (persons, organisations, armed groups): the tie-breaker of the weakest band. */
  titleEntities?: string[];
  /** Existing `happening` field, if any (ids are kept stable across runs). */
  happening?: string;
}

export const keyOf = (e: Pick<HpEvent, 'tracker' | 'id'>): string => `${e.tracker}/${e.id}`;
const dayNum = (d: string): number => Math.round(Date.parse(`${d}T00:00:00Z`) / 864e5);

export interface PairSignals {
  a: string;
  b: string;
  articles: string[];
  /** No shared article: the pair comes from `titleOnlyPairs` (related trackers, rule 1 only). */
  titleOnly?: boolean;
  days: number;
  overlap: number;
  common: number;
  sharedTitleEntities: string[];
}

export interface PairDecision extends PairSignals {
  decision: 'confirmed' | 'single-signal' | 'rejected-override' | 'read-different' | 'conflict';
  reason: string;
}

export function commonWords(a: string, b: string): number {
  const A = titleTokens(a);
  const B = titleTokens(b);
  let n = 0;
  for (const w of A) if (B.has(w)) n++;
  return n;
}

/** Articles → events, skipping roundups cited by more than MAX_EVENTS_PER_ARTICLE events. */
export function articleIndex(events: HpEvent[]): Map<string, number[]> {
  const idx = new Map<string, number[]>();
  events.forEach((e, i) => {
    const seen = new Set<string>();
    for (const s of e.sources) {
      const k = articleKey(s.url);
      if (!k || seen.has(k)) continue;
      seen.add(k);
      const l = idx.get(k) ?? [];
      l.push(i);
      idx.set(k, l);
    }
  });
  for (const [k, l] of idx) if (l.length > MAX_EVENTS_PER_ARTICLE || new Set(l.map((i) => events[i].tracker)).size < 2) idx.delete(k);
  return idx;
}

/** Events sharing an article with another tracker (any date): the duplicate count of §2. */
export function crossTrackerDuplicates(events: HpEvent[]): Set<string> {
  const by = new Map<string, Set<number>>();
  events.forEach((e, i) => {
    for (const s of e.sources) {
      const k = articleKey(s.url);
      if (!k) continue;
      const set = by.get(k) ?? new Set();
      set.add(i);
      by.set(k, set);
    }
  });
  const out = new Set<string>();
  for (const set of by.values()) {
    if (new Set([...set].map((i) => events[i].tracker)).size < 2) continue;
    for (const i of set) out.add(keyOf(events[i]));
  }
  return out;
}

export function candidatePairs(events: HpEvent[]): PairSignals[] {
  const idx = articleIndex(events);
  const pairs = new Map<string, PairSignals>();
  for (const [article, list] of [...idx].sort(([a], [b]) => a.localeCompare(b))) {
    for (let x = 0; x < list.length; x++) {
      for (let y = x + 1; y < list.length; y++) {
        const A = events[list[x]];
        const B = events[list[y]];
        if (A.tracker === B.tracker || !A.date || !B.date) continue;
        const days = Math.abs(dayNum(A.date) - dayNum(B.date));
        if (days > WINDOW_DAYS) continue;
        const [ka, kb] = [keyOf(A), keyOf(B)].sort();
        const k = `${ka}|${kb}`;
        const cur = pairs.get(k);
        if (cur) { if (!cur.articles.includes(article)) cur.articles.push(article); continue; }
        const ea = new Set(A.titleEntities ?? []);
        pairs.set(k, {
          a: ka,
          b: kb,
          articles: [article],
          days,
          overlap: Math.round(titleOverlap(A.title, B.title) * 100) / 100,
          common: commonWords(A.title, B.title),
          sharedTitleEntities: (B.titleEntities ?? []).filter((id) => ea.has(id)).sort(),
        });
      }
    }
  }
  return [...pairs.values()].sort((p, q) => q.overlap - p.overlap || q.common - p.common || p.a.localeCompare(q.a) || p.b.localeCompare(q.b));
}

/** Title-only pairs may be at most this many days apart. */
export const TITLE_ONLY_MAX_DAYS = 1;

export const trackerPairKey = (a: string, b: string): string => [a, b].sort().join('|');

/** An ingest link with no article in common needs this much of each title in the other event's text. */
export const LINK_MIN_TEXT = 0.4;

/**
 * How much of what the two titles say is told by the other event: the share
 * of each title's words found in the other's title and detail, averaged. On
 * the pairs read by hand, 98 in 100 that tell one fact reach LINK_MIN_TEXT;
 * of two events of the same days drawn at random, 3 in 1,000 do. Too many
 * different facts reach it as well (half of those that cite one article),
 * so it never groups a pair on its own: it backs a link the model proposed.
 */
export function textAgreement(a: { title: string; detail?: string }, b: { title: string; detail?: string }): number {
  const told = (x: { title: string }, y: { title: string; detail?: string }) => {
    const words = titleTokens(x.title);
    const text = titleTokens(`${y.title} ${y.detail ?? ''}`);
    return words.size ? [...words].filter((w) => text.has(w)).length / words.size : 0;
  };
  return Math.round(((told(a, b) + told(b, a)) / 2) * 100) / 100;
}

/** Tracker pairs ("a|b", sorted) where each tracker declares the other related. */
export function mutualRelatedPairs(declared: Map<string, Iterable<string>>): Set<string> {
  const out = new Set<string>();
  for (const [a, list] of declared) {
    for (const b of list) {
      if (a === b) continue;
      if ([...(declared.get(b) ?? [])].includes(a)) out.add(trackerPairKey(a, b));
    }
  }
  return out;
}

/** The names of a title: its capitalised words, "Russian-made" as "Russian", "S-400" whole. */
const namesIn = (title: string): Set<string> => new Set((title.match(/[\p{Lu}][\p{L}’']*(?:-\d+)?/gu) ?? []).filter((w) => !/^(?:The|A|An|In|Of|On|At|As|To|After|With)$/.test(w)));
const figuresIn = (title: string): Set<string> => new Set((title.match(/(?<![\p{L}\d-])\d[\d.,]*/gu) ?? []).map((n) => n.replace(/[.,]/g, '')));
const shared = (a: Set<string>, b: Set<string>): number => [...a].filter((x) => b.has(x)).length;

/**
 * May two topics nobody declared related be joined by their titles? Of one
 * day, and nearly the same words; or many of them, with two names in common,
 * no figure of one against another of the other, and one thing told in each.
 * "Türkiye says its S-400 systems have left the country" stood twice, in
 * Turkey and in NATO (1 Jan 2027). Read by hand over the whole corpus, 42 of
 * 45 pairs of the first kind tell one fact and 20 of 21 of the second; with
 * words alone the second took a toll in Gaza for one in Paraguay.
 */
export function oneFactByTitle(a: string, b: string, overlap: number, common: number): boolean {
  if (overlap >= 0.75 && common >= 4) return true;
  if (overlap < 0.6 || common < 5 || /[;—]/.test(a + b)) return false;
  const [na, nb] = [figuresIn(a), figuresIn(b)];
  if (na.size && nb.size && !shared(na, nb)) return false;
  return shared(namesIn(a), namesIn(b)) >= 2;
}

/**
 * Pairs that share no article (an article pair is already a candidate:
 * `existing`): of two mutually related trackers, titles that meet rule 1
 * within TITLE_ONLY_MAX_DAYS; of any two, `oneFactByTitle`.
 */
export function titleOnlyPairs(events: HpEvent[], related: Set<string>, existing: PairSignals[] = []): PairSignals[] {
  const have = new Set(existing.map((p) => `${p.a}|${p.b}`));
  const byTracker = new Map<string, HpEvent[]>();
  for (const e of events) {
    if (!e.date) continue;
    const l = byTracker.get(e.tracker) ?? [];
    l.push(e);
    byTracker.set(e.tracker, l);
  }
  const rule = CONFIRM_RULES[0];
  const out: PairSignals[] = [];
  for (const pair of [...related].sort()) {
    const [ta, tb] = pair.split('|');
    const A = byTracker.get(ta) ?? [];
    const byDay = new Map<number, HpEvent[]>();
    for (const e of byTracker.get(tb) ?? []) {
      const d = dayNum(e.date!);
      byDay.set(d, [...(byDay.get(d) ?? []), e]);
    }
    for (const a of A) {
      const da = dayNum(a.date!);
      for (let off = -TITLE_ONLY_MAX_DAYS; off <= TITLE_ONLY_MAX_DAYS; off++) {
        for (const b of byDay.get(da + off) ?? []) {
          const [ka, kb] = [keyOf(a), keyOf(b)].sort();
          if (have.has(`${ka}|${kb}`)) continue;
          const overlap = Math.round(titleOverlap(a.title, b.title) * 100) / 100;
          if (overlap < rule.overlap) continue;
          const common = commonWords(a.title, b.title);
          if (common < rule.common) continue;
          have.add(`${ka}|${kb}`);
          const ea = new Set(a.titleEntities ?? []);
          out.push({ a: ka, b: kb, articles: [], titleOnly: true, days: Math.abs(off), overlap, common, sharedTitleEntities: (b.titleEntities ?? []).filter((id) => ea.has(id)).sort() });
        }
      }
    }
  }
  const byDate = new Map<string, HpEvent[]>();
  // A whole day: "Jul 2026" says nothing of two facts being one.
  for (const e of events) if (e.date?.length === 10) byDate.set(e.date, [...(byDate.get(e.date) ?? []), e]);
  for (const day of byDate.values()) {
    for (let x = 0; x < day.length; x++) for (let y = x + 1; y < day.length; y++) {
      const [a, b] = [day[x], day[y]];
      if (a.tracker === b.tracker) continue;
      const [ka, kb] = [keyOf(a), keyOf(b)].sort();
      if (have.has(`${ka}|${kb}`)) continue;
      const overlap = Math.round(titleOverlap(a.title, b.title) * 100) / 100;
      if (overlap < 0.6) continue;
      const common = commonWords(a.title, b.title);
      if (!oneFactByTitle(a.title, b.title, overlap, common)) continue;
      have.add(`${ka}|${kb}`);
      const ea = new Set(a.titleEntities ?? []);
      out.push({ a: ka, b: kb, articles: [], titleOnly: true, days: 0, overlap, common, sharedTitleEntities: (b.titleEntities ?? []).filter((id) => ea.has(id)).sort() });
    }
  }
  return out;
}

/**
 * Article candidates first, then title-only pairs, each strongest first (the
 * order `cluster` merges in). Article pairs go first so a title-only pair
 * can only add to the groups they form, never take a member from one: the
 * union-find refuses a second event of one tracker, so whichever pair
 * merges first wins.
 */
export function allPairs(events: HpEvent[], related: Set<string> = new Set()): PairSignals[] {
  const cand = candidatePairs(events);
  const byStrength = (p: PairSignals, q: PairSignals) => q.overlap - p.overlap || q.common - p.common || p.a.localeCompare(q.a) || p.b.localeCompare(q.b);
  return [...cand, ...titleOnlyPairs(events, related, cand).sort(byStrength)];
}

/**
 * The decided pairs (an accepted ingest link, a pair read by hand) that no
 * article makes a candidate, as pairs `cluster` can take.
 */
export function decidedPairs(events: HpEvent[], keys: Iterable<string>, existing: PairSignals[]): PairSignals[] {
  const byKey = new Map(events.map((e) => [keyOf(e), e]));
  const have = new Set(existing.map((p) => `${p.a}|${p.b}`));
  const out: PairSignals[] = [];
  for (const key of [...keys].sort()) {
    if (have.has(key)) continue;
    const [ka, kb] = key.split('|');
    const a = byKey.get(ka);
    const b = byKey.get(kb);
    if (!a?.date || !b?.date || a.tracker === b.tracker) continue;
    const days = Math.abs(dayNum(a.date) - dayNum(b.date));
    if (days > WINDOW_DAYS) continue;
    have.add(key);
    out.push({ a: ka, b: kb, articles: [], titleOnly: true, days, overlap: Math.round(titleOverlap(a.title, b.title) * 100) / 100, common: commonWords(a.title, b.title), sharedTitleEntities: [] });
  }
  return out;
}

/** Which confirmation rule a pair meets, or null. */
export function confirmRule(p: Pick<PairSignals, 'overlap' | 'common' | 'sharedTitleEntities' | 'days'>): number | null {
  const i = CONFIRM_RULES.findIndex(
    (r) => p.overlap >= r.overlap && p.common >= r.common && (!r.entity || p.sharedTitleEntities.length > 0) && (!r.sameDay || p.days === 0),
  );
  return i < 0 ? null : i;
}

export interface Happening {
  id: string;
  date: string;
  title: string;
  members: { tracker: string; event: string; date: string; title: string }[];
  sources: { url: string; name?: string; tier?: number }[];
  articles: string[];
}

export function happeningId(date: string, firstMemberKey: string): string {
  return `hp_${date.replace(/-/g, '')}_${crypto.createHash('sha1').update(firstMemberKey).digest('hex').slice(0, 6)}`;
}

/** ontology/happenings/pairs-read.json: what a person decided after reading both events. */
export interface ReadPairs {
  /** Sorted "a|b" → true when both events tell one fact. */
  verdicts: Map<string, boolean>;
  /** Share of same-fact pairs in the random draw: what the pairs nobody read are assumed to hold. */
  unreadSameShare: number;
}

export function parseReadPairs(raw: unknown): ReadPairs {
  const file = (raw ?? {}) as { unreadSameShare?: unknown; pairs?: { a?: unknown; b?: unknown; same?: unknown }[] };
  const verdicts = new Map<string, boolean>();
  for (const p of file.pairs ?? []) {
    if (typeof p.a !== 'string' || typeof p.b !== 'string' || typeof p.same !== 'boolean') throw new Error(`pairs-read.json: a pair needs a, b and same: ${JSON.stringify(p)}`);
    const key = [p.a, p.b].sort().join('|');
    if (verdicts.has(key) && verdicts.get(key) !== p.same) throw new Error(`pairs-read.json: two verdicts for ${key}`);
    verdicts.set(key, p.same);
  }
  return { verdicts, unreadSameShare: typeof file.unreadSameShare === 'number' ? file.unreadSameShare : 0 };
}

export interface CoverageEstimate {
  /** Pairs that cite one article and, as far as was read, tell one fact. */
  sameFactPairs: number;
  /** Share of them that is grouped. */
  coverage: number;
  /** Events telling a fact another tracker tells, with no link between them. */
  unlinkedEvents: number;
}

/**
 * How many of the pairs that tell one fact are grouped. The first measure of
 * ON-06 divided by every event that cites an article another tracker cites
 * (30.6 % grouped, against a target of 90 %), but most of the ungrouped ones
 * tell different facts: 21 of 90 drawn at random were the same one. So the
 * denominator here is what was confirmed, plus the pairs whose merge was
 * refused, plus the share of the unread ones the random draw says are the
 * same fact. `include` limits `unlinkedEvents` to some events (the last month).
 */
export function estimatedCoverage(r: ClusterResult, read: ReadPairs, include: (eventKey: string) => boolean = () => true): CoverageEstimate {
  const grouped = new Set(r.happenings.flatMap((h) => h.members.map((m) => `${m.tracker}/${m.event}`)));
  const alone = (list: PairDecision[]) => new Set(list.flatMap((d) => [d.a, d.b]).filter((k) => !grouped.has(k) && include(k)));
  const of = (kind: PairDecision['decision']) => r.decisions.filter((d) => d.decision === kind);
  const confirmed = of('confirmed').length;
  const refused = of('conflict');
  const unread = of('single-signal').filter((d) => !d.titleOnly);
  const sameFactPairs = Math.round(confirmed + refused.length + unread.length * read.unreadSameShare);
  const refusedAlone = alone(refused);
  const unreadAlone = [...alone(unread)].filter((k) => !refusedAlone.has(k)).length;
  return {
    sameFactPairs,
    coverage: sameFactPairs === 0 ? 1 : Math.round((confirmed / sameFactPairs) * 1000) / 1000,
    unlinkedEvents: Math.round(refusedAlone.size + unreadAlone * read.unreadSameShare),
  };
}

export interface ClusterResult {
  happenings: Happening[];
  decisions: PairDecision[];
}

/**
 * Confirm pairs, cluster them and build the happenings. `rejected` holds
 * pair keys ("a|b", sorted) an override rejects for good. `accepted` holds
 * pair keys an ingest proposal linked and scripts/ontology/ingest-accept.ts
 * accepted (ON-07): a candidate pair (same article within the window) whose
 * titles do not agree is still confirmed, because the model that wrote one
 * event said it is the same fact — the second signal. A rejection wins over
 * it, and the cluster's own refusals (two events of one tracker, a span over
 * WINDOW_DAYS) still apply. `read` holds what a person decided about a pair
 * after reading both events: it wins over the rules and over an ingest link.
 */
export function cluster(
  events: HpEvent[],
  pairs: PairSignals[],
  rejected: Set<string> = new Set(),
  accepted: Set<string> = new Set(),
  read: ReadPairs['verdicts'] = new Map(),
): ClusterResult {
  const byKey = new Map(events.map((e) => [keyOf(e), e]));
  const parent = new Map<string, string>();
  const members = new Map<string, Set<string>>();
  const find = (k: string): string => {
    let r = k;
    while (parent.get(r) && parent.get(r) !== r) r = parent.get(r)!;
    parent.set(k, r);
    return r;
  };
  const ensure = (k: string) => { if (!parent.has(k)) { parent.set(k, k); members.set(k, new Set([k])); } };
  const decisions: PairDecision[] = [];
  for (const p of pairs) {
    const anyRule = confirmRule(p);
    // A title-only pair has no article to back the weaker bands: rule 1 or nothing.
    const titleRule = p.titleOnly && anyRule !== 0 ? null : anyRule;
    const verdict = read.get(`${p.a}|${p.b}`);
    const linked = titleRule === null && (verdict === true || accepted.has(`${p.a}|${p.b}`));
    const rule = linked ? -1 : titleRule;
    if (verdict === false && !rejected.has(`${p.a}|${p.b}`)) { decisions.push({ ...p, decision: 'read-different', reason: 'read by hand: two facts (ontology/happenings/pairs-read.json)' }); continue; }
    if (rejected.has(`${p.a}|${p.b}`)) { decisions.push({ ...p, decision: 'rejected-override', reason: 'pair rejected in ontology/happenings/overrides.json' }); continue; }
    if (rule === null) {
      decisions.push({
        ...p,
        decision: 'single-signal',
        reason: p.titleOnly
          ? `related trackers, no shared article, titles below rule 1 (overlap ${p.overlap}, ${p.common} common words)`
          : `same article within ${p.days} d, titles do not agree (overlap ${p.overlap}, ${p.common} common words, ${p.sharedTitleEntities.length} shared title entities)`,
      });
      continue;
    }
    ensure(p.a);
    ensure(p.b);
    const ra = find(p.a);
    const rb = find(p.b);
    const ruleName = linked ? (verdict ? 'read by hand' : 'ingest link') : `rule ${rule + 1}`;
    if (ra === rb) { decisions.push({ ...p, decision: 'confirmed', reason: `${ruleName}; already in the same happening` }); continue; }
    const merged = [...members.get(ra)!, ...members.get(rb)!].map((k) => byKey.get(k)!);
    const trackers = merged.map((e) => e.tracker);
    const days = merged.map((e) => dayNum(e.date!));
    if (new Set(trackers).size !== trackers.length) { decisions.push({ ...p, decision: 'conflict', reason: 'would put two events of one tracker in a happening' }); continue; }
    if (Math.max(...days) - Math.min(...days) > WINDOW_DAYS) { decisions.push({ ...p, decision: 'conflict', reason: `would stretch the happening beyond ${WINDOW_DAYS} days` }); continue; }
    parent.set(rb, ra);
    for (const k of members.get(rb)!) members.get(ra)!.add(k);
    members.delete(rb);
    decisions.push({
      ...p,
      decision: 'confirmed',
      reason: linked
        ? verdict ? 'read by hand: one fact (ontology/happenings/pairs-read.json); titles do not agree'
        : `ingest link: the model linked the events and ingest-accept.ts accepted it (${p.titleOnly ? 'each tells what the other says' : 'same article within the window'}); titles do not agree`
        : `rule ${rule + 1}: overlap >= ${CONFIRM_RULES[rule].overlap}, >= ${CONFIRM_RULES[rule].common} common words${CONFIRM_RULES[rule].entity ? ', a shared title actor' : ''}${CONFIRM_RULES[rule].sameDay ? ', same day' : ''}` +
          (p.titleOnly ? '; no shared article, the two trackers declare each other related' : ''),
    });
  }
  const happenings: Happening[] = [];
  const pairArticles = new Map<string, string[]>();
  for (const d of decisions) if (d.decision === 'confirmed') for (const k of [d.a, d.b]) pairArticles.set(k, [...new Set([...(pairArticles.get(k) ?? []), ...d.articles])]);
  for (const [root, set] of members) {
    // A pair whose merge was refused leaves its events as singletons: not happenings.
    if (find(root) !== root || set.size < 2) continue;
    const evs = [...set].map((k) => byKey.get(k)!).sort((x, y) => x.date!.localeCompare(y.date!) || keyOf(x).localeCompare(keyOf(y)));
    const date = evs[0].date!;
    // Keep an id the members already carry (the majority one), so re-runs and growing groups do not churn.
    const carried = new Map<string, number>();
    for (const e of evs) if (e.happening) carried.set(e.happening, (carried.get(e.happening) ?? 0) + 1);
    const kept = [...carried].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0];
    // A kept id must still carry the happening's date (an earlier member may have joined).
    const id = kept && kept.slice(3, 11) === date.replace(/-/g, '') ? kept : happeningId(date, keyOf(evs[0]));
    const bestTier = (e: HpEvent) => Math.min(...e.sources.map((s) => (typeof s.tier === 'number' ? s.tier : 9)), 9);
    const canonical = [...evs].sort((x, y) => bestTier(x) - bestTier(y) || x.date!.localeCompare(y.date!) || keyOf(x).localeCompare(keyOf(y)))[0];
    const sources = new Map<string, Happening['sources'][number]>();
    for (const e of evs) {
      for (const s of e.sources) {
        if (typeof s.url !== 'string') continue;
        const k = articleKey(s.url) ?? s.url;
        const prev = sources.get(k);
        if (!prev || (s.tier ?? 9) < (prev.tier ?? 9)) sources.set(k, { url: s.url, ...(s.name ? { name: s.name } : {}), ...(typeof s.tier === 'number' ? { tier: s.tier } : {}) });
      }
    }
    happenings.push({
      id,
      date,
      title: canonical.title,
      members: evs.map((e) => ({ tracker: e.tracker, event: e.id, date: e.date!, title: e.title })),
      sources: [...sources.values()].sort((a, b) => (a.tier ?? 9) - (b.tier ?? 9) || a.url.localeCompare(b.url)),
      articles: [...new Set(evs.flatMap((e) => pairArticles.get(keyOf(e)) ?? []))].sort(),
    });
  }
  // Two groups must never share an id (a kept id is claimed by the first group, by date).
  happenings.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  const used = new Set<string>();
  for (const h of happenings) {
    if (used.has(h.id)) h.id = happeningId(h.date, `${h.members[0].tracker}/${h.members[0].event}`);
    used.add(h.id);
  }
  return { happenings: happenings.sort((a, b) => a.id.localeCompare(b.id)), decisions };
}
