/**
 * ontology/arcs.ts — stories across days (ontology plan ON-12, §7 "Video y
 * social"). An arc is a chain of events of one tracker, or of a few trackers
 * joined by a relation, over days or weeks.
 *
 * Steps are linked by:
 *  - a typed relation (relations.ts): `causes` / `respondsTo`;
 *  - a shared happening (ON-06): the same fact told by several trackers is
 *    one step, so an arc can cross from one tracker to another through it;
 *  - `thread`: two events of one tracker at most THREAD_GAP_DAYS apart whose
 *    titles share THREAD_MIN_RARE words that tracker rarely uses ("Sandy
 *    Cay", "Ojocaliente car bomb"). A thread says the story continued, never
 *    that one step caused the next, so whatever is published from it must
 *    say "follows", not "after" or "because".
 *
 * Pure: no I/O, no imports beyond relations.ts. The video brief and the
 * social queue call it with the newest events, so arcs are as fresh as the
 * data, not as the weekly ontology refresh.
 */
import { eventKey, earlierOf, laterOf, leadPart, relationTokens, type EventRelation } from './relations';

/** An arc is active when its newest step is at most this many days before the date asked about. */
export const ACTIVE_DAYS = 3;
/** Only steps of the last LOOKBACK_DAYS count. */
export const LOOKBACK_DAYS = 30;
/** Thread links join events at most this many days apart… */
export const THREAD_GAP_DAYS = 7;
/** …sharing at least this many title words that are rare in the tracker… */
export const THREAD_MIN_RARE = 2;
/** …a word being rare when at most this many of the tracker's titles use it (or RARE_SHARE of them). */
export const THREAD_RARE_DF = 5;
export const THREAD_RARE_SHARE = 0.02;
/** Two titles this alike tell one fact twice (a duplicate, not a next step). */
export const THREAD_DUPLICATE_OVERLAP = 0.6;
/** An arc longer than this keeps its newest steps. */
export const MAX_STEPS = 8;

export type ArcLinkKind = 'causes' | 'respondsTo' | 'happening' | 'thread';

export interface ArcEvent {
  tracker: string;
  id: string;
  /** YYYY-MM-DD; undated events take no part. */
  date: string | null;
  title: string;
  happening?: string;
}

export interface ArcStep {
  tracker: string;
  event: string;
  date: string;
  title: string;
  happening?: string;
  /** How this step joins the step before it (absent on the first step). */
  link?: { kind: ArcLinkKind; to: string };
}

export interface Arc {
  /** Key of the first step: stable while the arc grows at its end. */
  id: string;
  trackers: string[];
  start: string;
  end: string;
  steps: ArcStep[];
}

export interface ArcInput {
  /** Every event of the trackers concerned (the whole history: word rarity is measured on it). */
  events: ArcEvent[];
  relations: EventRelation[];
}

const dayNum = (d: string): number => Math.round(Date.parse(`${d}T00:00:00Z`) / 864e5);
const isDate = (d: unknown): d is string => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d);

export function addDays(date: string, days: number): string {
  return new Date((dayNum(date) + days) * 864e5).toISOString().slice(0, 10);
}

export interface Edge {
  /** The earlier event's key. */
  a: string;
  b: string;
  kind: ArcLinkKind;
}

/** Thread links of one tracker's dated events (sorted by date): at most one to an earlier event each. */
export function threadEdges(events: Array<ArcEvent & { date: string }>, all: ArcEvent[], from: string): Edge[] {
  const df = new Map<string, number>();
  for (const e of all) for (const w of relationTokens(e.title)) df.set(w, (df.get(w) ?? 0) + 1);
  const rareMax = Math.max(THREAD_RARE_DF, Math.floor(all.length * THREAD_RARE_SHARE));
  const rare = (w: string) => (df.get(w) ?? 0) <= rareMax;
  const recent = events.filter((e) => e.date >= from);
  const tokens = new Map(recent.map((e) => [eventKey(e), { all: relationTokens(e.title), lead: relationTokens(leadPart(e.title)) }]));
  const edges: Edge[] = [];
  for (let i = 0; i < recent.length; i++) {
    const e = recent[i];
    const te = tokens.get(eventKey(e))!;
    let best: { key: string; shared: number; days: number } | null = null;
    for (let j = i - 1; j >= 0; j--) {
      const p = recent[j];
      const days = dayNum(e.date) - dayNum(p.date);
      if (days > THREAD_GAP_DAYS) break;
      if (p.id === e.id) continue;
      const tp = tokens.get(eventKey(p))!;
      // Words that are rare in the tracker and lead both titles.
      const shared = [...te.lead].filter((w) => rare(w) && tp.lead.has(w)).length;
      if (shared < THREAD_MIN_RARE) continue;
      let common = 0;
      for (const w of te.all) if (tp.all.has(w)) common++;
      if (common / Math.min(te.all.size, tp.all.size) >= THREAD_DUPLICATE_OVERLAP) continue;
      if (!best || shared > best.shared || (shared === best.shared && days < best.days)) best = { key: eventKey(p), shared, days };
    }
    if (best) edges.push({ a: best.key, b: eventKey(e), kind: 'thread' });
  }
  return edges;
}

/**
 * Every arc with at least two steps among the events of the LOOKBACK_DAYS
 * before `asOf` (inclusive), newest arc first.
 */
export function buildArcs(input: ArcInput, asOf: string): Arc[] {
  const from = addDays(asOf, -LOOKBACK_DAYS);
  const byKey = new Map<string, ArcEvent & { date: string }>();
  const byTracker = new Map<string, ArcEvent[]>();
  for (const e of input.events) {
    const list = byTracker.get(e.tracker) ?? [];
    list.push(e);
    byTracker.set(e.tracker, list);
    if (isDate(e.date) && e.date >= from && e.date <= asOf) byKey.set(eventKey(e), e as ArcEvent & { date: string });
  }

  const edges: Edge[] = [];
  for (const r of input.relations) {
    const a = eventKey({ tracker: earlierOf(r).tracker, id: earlierOf(r).event });
    const b = eventKey({ tracker: laterOf(r).tracker, id: laterOf(r).event });
    if (byKey.has(a) && byKey.has(b)) edges.push({ a, b, kind: r.type });
  }
  const byHappening = new Map<string, string[]>();
  for (const [k, e] of byKey) if (e.happening) byHappening.set(e.happening, [...(byHappening.get(e.happening) ?? []), k]);
  for (const keys of byHappening.values()) for (let i = 1; i < keys.length; i++) edges.push({ a: keys[0], b: keys[i], kind: 'happening' });
  for (const [tracker, all] of [...byTracker].sort(([a], [b]) => a.localeCompare(b))) {
    const dated = [...byKey.values()].filter((e) => e.tracker === tracker).sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
    edges.push(...threadEdges(dated, all, from));
  }

  // Union-find over the edges.
  const parent = new Map<string, string>();
  const find = (k: string): string => {
    let r = k;
    while (parent.get(r) !== r) r = parent.get(r)!;
    let c = k;
    while (parent.get(c) !== r) {
      const n = parent.get(c)!;
      parent.set(c, r);
      c = n;
    }
    return r;
  };
  for (const e of edges) {
    for (const k of [e.a, e.b]) if (!parent.has(k)) parent.set(k, k);
    const ra = find(e.a);
    const rb = find(e.b);
    if (ra !== rb) parent.set(ra < rb ? rb : ra, ra < rb ? ra : rb);
  }
  const groups = new Map<string, string[]>();
  for (const k of parent.keys()) {
    const r = find(k);
    groups.set(r, [...(groups.get(r) ?? []), k]);
  }

  // Strongest link first when a step has several to earlier steps.
  const rank: Record<ArcLinkKind, number> = { respondsTo: 0, causes: 1, happening: 2, thread: 3 };
  const arcs: Arc[] = [];
  for (const keys of groups.values()) {
    if (keys.length < 2) continue;
    const set = new Set(keys);
    const ordered = keys
      .map((k) => byKey.get(k)!)
      .sort((a, b) => a.date.localeCompare(b.date) || a.tracker.localeCompare(b.tracker) || a.id.localeCompare(b.id));
    const position = new Map(ordered.map((e, i) => [eventKey(e), i]));
    const steps: ArcStep[] = ordered.map((e, i) => {
      const k = eventKey(e);
      const links = edges
        .filter((x) => set.has(x.a) && set.has(x.b) && (x.a === k || x.b === k))
        .map((x) => ({ kind: x.kind, to: x.a === k ? x.b : x.a }))
        .filter((x) => position.get(x.to)! < i)
        .sort((u, v) => rank[u.kind] - rank[v.kind] || position.get(v.to)! - position.get(u.to)!);
      return {
        tracker: e.tracker,
        event: e.id,
        date: e.date,
        title: e.title,
        ...(e.happening ? { happening: e.happening } : {}),
        ...(links[0] ? { link: links[0] } : {}),
      };
    });
    const kept = steps.slice(-MAX_STEPS);
    if (kept[0]?.link && !kept.some((s) => eventKey({ tracker: s.tracker, id: s.event }) === kept[0].link!.to)) {
      const { link: _dropped, ...first } = kept[0];
      kept[0] = first;
    }
    arcs.push({
      id: eventKey({ tracker: kept[0].tracker, id: kept[0].event }),
      trackers: [...new Set(kept.map((s) => s.tracker))].sort(),
      start: kept[0].date,
      end: kept[kept.length - 1].date,
      steps: kept,
    });
  }
  return arcs.sort((a, b) => b.end.localeCompare(a.end) || a.id.localeCompare(b.id));
}

/** Arcs whose newest step is at most ACTIVE_DAYS before `asOf`. */
export function activeArcs(input: ArcInput, asOf: string, activeDays = ACTIVE_DAYS): Arc[] {
  const since = addDays(asOf, -activeDays);
  return buildArcs(input, asOf).filter((a) => a.end >= since);
}

/** The arc step for an event, with the step before it, when the event is in one of `arcs`. */
export function stepOf(arcs: Arc[], tracker: string, event: string): { arc: Arc; step: ArcStep; previous?: ArcStep } | null {
  for (const arc of arcs) {
    const i = arc.steps.findIndex((s) => s.tracker === tracker && s.event === event);
    if (i < 0) continue;
    const step = arc.steps[i];
    const previous = step.link ? arc.steps.find((s) => eventKey({ tracker: s.tracker, id: s.event }) === step.link!.to) : undefined;
    return { arc, step, ...(previous ? { previous } : {}) };
  }
  return null;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "Dec 12" */
export function shortDate(date: string): string {
  return `${MONTHS[Number(date.slice(5, 7)) - 1]} ${Number(date.slice(8, 10))}`;
}

/**
 * "Follows Dec 12: Thirteen killed in helicopter crash in Somalia" — what a
 * step follows, for a slide or a post. "Follows" whatever the link: it is
 * true of a thread as of a relation, and it claims no cause. Null when the
 * line would pass `maxChars`: a shorter title is never made by cutting one.
 */
export function followsLine(previous: Pick<ArcStep, 'date' | 'title'>, maxChars: number): string | null {
  const title = previous.title.trim().replace(/[.;:,]+$/, '');
  const line = `Follows ${shortDate(previous.date)}: ${title}`;
  return line.length <= maxChars ? line : null;
}
