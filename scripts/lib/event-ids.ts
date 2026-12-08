/**
 * Event ID uniqueness — detection (used by validate-tracker-data.ts) and
 * repair (used by dedupe-event-ids.ts).
 *
 * Why this exists: an event page and its OG image live at
 * `/{tracker}/events/{date}-{kebab(id)}`. Two events of one tracker with the
 * same ID (or IDs that kebab to the same string, such as `a_b` and `a-b`)
 * produce the same route, Astro renders one, logs "Could not render ... conflicts
 * with higher priority route" for the other and the build still goes green.
 * In December 2026 that was 196 events with no page and no OG image.
 *
 * Almost every duplicate found then was one event written twice by the nightly
 * update: once into an era of `timeline.json` and once into
 * `events/YYYY-MM-DD.json`.
 */
import fs from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { eventToSlug } from '../../src/lib/event-slug.js';
import { resolveEventDate } from '../../src/lib/timeline-utils.js';

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };
export type EventObject = Record<string, Json> & { id: string };

/** One event as it sits on disk. */
export interface EventOccurrence {
  /** Relative to the tracker's data dir: `timeline.json` or `events/YYYY-MM-DD.json`. */
  file: string;
  /** Index path inside the file: `[era, event]` for timeline.json, `[event]` for a partition. */
  index: number[];
  event: EventObject;
  /** `year` as the build sees it (partition files supply the missing day/year, as in src/lib/data.ts). */
  effectiveYear: string;
}

export interface DuplicateGroup {
  key: string;
  occurrences: EventOccurrence[];
}

/**
 * The part of the permalink slug that comes from the ID. Derived from
 * `eventToSlug` itself so the check can never drift from the route.
 */
export function eventIdKey(id: string): string {
  return eventToSlug('', id).slice(1);
}

const MONTH_LABELS: Record<string, string> = {
  '01': 'Jan', '02': 'Feb', '03': 'Mar', '04': 'Apr', '05': 'May', '06': 'Jun',
  '07': 'Jul', '08': 'Aug', '09': 'Sep', '10': 'Oct', '11': 'Nov', '12': 'Dec',
};

/** Mirrors the year normalisation `loadTimeline()` in src/lib/data.ts applies to partitions. */
export function effectiveYear(rawYear: unknown, file: string): string {
  const year = String(rawYear ?? '');
  const m = file.match(/(\d{4})-(\d{2})-(\d{2})\.json$/);
  if (!m || !MONTH_LABELS[m[2]]) return year;
  if (/^\d{4}$/.test(year)) return `${MONTH_LABELS[m[2]]} ${Number(m[3])}, ${m[1]}`;
  if (/^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+\d{1,2}$/i.test(year)) return `${year}, ${m[1]}`;
  return year;
}

function isEvent(v: unknown): v is EventObject {
  return !!v && typeof v === 'object' && !Array.isArray(v) && typeof (v as { id?: unknown }).id === 'string';
}

function readJson(file: string): unknown {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return undefined; // JSON errors are the validator's syntax check's job
  }
}

/** Every event of one tracker, timeline.json first, then partitions by date. */
export function collectEvents(dataDir: string): EventOccurrence[] {
  const out: EventOccurrence[] = [];
  const timeline = readJson(path.join(dataDir, 'timeline.json'));
  if (Array.isArray(timeline)) {
    timeline.forEach((era, e) => {
      const events = (era as { events?: unknown })?.events;
      if (!Array.isArray(events)) return;
      events.forEach((ev, i) => {
        if (isEvent(ev)) out.push({ file: 'timeline.json', index: [e, i], event: ev, effectiveYear: effectiveYear(ev.year, 'timeline.json') });
      });
    });
  }
  const eventsDir = path.join(dataDir, 'events');
  if (fs.existsSync(eventsDir)) {
    for (const name of fs.readdirSync(eventsDir).filter((f) => f.endsWith('.json')).sort()) {
      const file = `events/${name}`;
      const arr = readJson(path.join(eventsDir, name));
      if (!Array.isArray(arr)) continue;
      arr.forEach((ev, i) => {
        if (isEvent(ev)) out.push({ file, index: [i], event: ev, effectiveYear: effectiveYear(ev.year, file) });
      });
    }
  }
  return out;
}

export function findDuplicateEventIds(occurrences: EventOccurrence[]): DuplicateGroup[] {
  const byKey = new Map<string, EventOccurrence[]>();
  for (const occ of occurrences) {
    const key = eventIdKey(occ.event.id);
    const list = byKey.get(key);
    if (list) list.push(occ);
    else byKey.set(key, [occ]);
  }
  return [...byKey.entries()].filter(([, list]) => list.length > 1).map(([key, list]) => ({ key, occurrences: list }));
}

// ── Deciding what a duplicate is ──

export function dayDate(occ: EventOccurrence): string | null {
  return resolveEventDate(occ.effectiveYear);
}

function yearOf(occ: EventOccurrence): string | null {
  return occ.effectiveYear.match(/\b(\d{4})\b/)?.[1] ?? null;
}

function normTitle(t: unknown): string {
  return String(t ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

const DAY_MS = 86_400_000;
/** Same window the nightly prompt uses to call two reports one event. */
export const SAME_EVENT_DAYS = 2;

/**
 * Two occurrences that share an ID are the same event when their titles match,
 * or when their dates agree: within ±2 days, or the same year when one of them
 * only has a year (the timeline.json copy is often just "2026").
 */
export function isSameEvent(a: EventOccurrence, aEvent: EventObject, b: EventOccurrence, bEvent: EventObject): boolean {
  if (normTitle(aEvent.title) !== '' && normTitle(aEvent.title) === normTitle(bEvent.title)) return true;
  const da = dayDate(a);
  const db = dayDate(b);
  if (da && db) return Math.abs(Date.parse(da) - Date.parse(db)) <= SAME_EVENT_DAYS * DAY_MS;
  const ya = yearOf(a);
  const yb = yearOf(b);
  if (ya && yb) return ya === yb;
  return a.effectiveYear === b.effectiveYear;
}

/**
 * Which copy keeps its place in the files: one with a day-level date (it is the
 * one that gets a page), a daily partition over timeline.json (where the
 * nightly writes events and the review manifest looks for gaps), then the
 * earlier date.
 */
export function pickKeeper(a: EventOccurrence, b: EventOccurrence): EventOccurrence {
  const da = dayDate(a);
  const db = dayDate(b);
  if (!!da !== !!db) return da ? a : b;
  const pa = a.file.startsWith('events/');
  const pb = b.file.startsWith('events/');
  if (pa !== pb) return pa ? a : b;
  if (da && db && da !== db) return da < db ? a : b;
  return a;
}

function richness(ev: EventObject): [number, number] {
  const len = (v: unknown) => (Array.isArray(v) ? v.length : 0);
  return [String(ev.detail ?? '').length, len(ev.sources) + len(ev.media)];
}

function unionBy(primary: Json, secondary: Json, keyOf: (item: Json) => string): Json {
  if (!Array.isArray(primary)) return Array.isArray(secondary) ? secondary : primary;
  if (!Array.isArray(secondary)) return primary;
  const seen = new Set(primary.map(keyOf));
  const out = [...primary];
  for (const item of secondary) {
    const k = keyOf(item);
    if (!seen.has(k)) {
      seen.add(k);
      out.push(item);
    }
  }
  return out;
}

const urlKey = (item: Json): string => {
  if (item && typeof item === 'object' && !Array.isArray(item)) {
    const url = typeof item.url === 'string' ? item.url.trim().replace(/\/+$/, '') : '';
    if (url) return `url:${url}`;
    return `name:${String(item.name ?? '').toLowerCase()}|${String(item.tier ?? '')}`;
  }
  return JSON.stringify(item);
};

/**
 * Merge two copies of one event. The keeper's identity (`id`, `year`, `date`)
 * stays; text fields come from the richer copy (longer `detail`, then more
 * sources + media); sources, media and weaponTypes are unioned.
 */
export function mergeEvents(keeper: EventObject, other: EventObject): EventObject {
  const [rk, ro] = [richness(keeper), richness(other)];
  const keeperRicher = rk[0] !== ro[0] ? rk[0] > ro[0] : rk[1] >= ro[1];
  const richer = keeperRicher ? keeper : other;
  const poorer = keeperRicher ? other : keeper;
  const keys = [...new Set([...Object.keys(keeper), ...Object.keys(richer), ...Object.keys(poorer)])];
  const out: Record<string, Json> = {};
  for (const k of keys) {
    let v: Json | undefined;
    if (k === 'id' || k === 'year' || k === 'date') v = keeper[k];
    else if (k === 'sources' || k === 'media') v = unionBy(richer[k] ?? null, poorer[k] ?? null, urlKey);
    else if (k === 'weaponTypes') v = unionBy(richer[k] ?? null, poorer[k] ?? null, (x) => JSON.stringify(x));
    else if (k === 'lastUpdated') {
      const vals = [keeper[k], other[k]].filter((x): x is string => typeof x === 'string').sort();
      v = vals[vals.length - 1];
    } else v = k in richer ? richer[k] : poorer[k];
    if (v !== undefined) out[k] = v;
  }
  return out as EventObject;
}

/** A new ID in the old one's style: `-{date}` (or `_{date}`) first, then `-2`, `-3`… */
export function uniqueId(id: string, date: string | null, taken: Set<string>): string {
  const sep = id.includes('_') && !id.includes('-') ? '_' : '-';
  const candidates: string[] = [];
  if (date && !id.includes(date)) candidates.push(`${id}${sep}${date}`);
  for (let n = 2; n < 1000; n++) candidates.push(`${id}${sep}${n}`);
  const found = candidates.find((c) => !taken.has(eventIdKey(c)));
  if (!found) throw new Error(`No free ID for ${id}`);
  return found;
}

// ── Planning ──

export type DedupeAction =
  | { type: 'merge'; key: string; keep: EventOccurrence; remove: EventOccurrence }
  | { type: 'rename'; key: string; occurrence: EventOccurrence; from: string; to: string };

export interface DedupePlan {
  actions: DedupeAction[];
  /** Final content per surviving occurrence that changed; keyed by `file#index`. */
  updates: Map<string, { occurrence: EventOccurrence; event: EventObject }>;
  /** Occurrences to delete; keyed by `file#index`. */
  removals: Map<string, EventOccurrence>;
}

export const occKey = (o: EventOccurrence) => `${o.file}#${o.index.join('.')}`;

function sortKey(o: EventOccurrence): string {
  return dayDate(o) ?? `${yearOf(o) ?? '9999'}-99-99`;
}

export function planDedupe(occurrences: EventOccurrence[]): DedupePlan {
  const order = new Map(occurrences.map((o, i) => [occKey(o), i]));
  const taken = new Set(occurrences.map((o) => eventIdKey(o.event.id)));
  const plan: DedupePlan = { actions: [], updates: new Map(), removals: new Map() };

  for (const group of findDuplicateEventIds(occurrences)) {
    const sorted = [...group.occurrences].sort(
      (a, b) => sortKey(a).localeCompare(sortKey(b)) || order.get(occKey(a))! - order.get(occKey(b))!,
    );
    const survivors: { occ: EventOccurrence; event: EventObject }[] = [];
    for (const occ of sorted) {
      const match = survivors.find((s) => isSameEvent(s.occ, s.event, occ, occ.event));
      if (match) {
        const keeper = pickKeeper(match.occ, occ);
        if (keeper === match.occ) {
          match.event = mergeEvents(match.event, occ.event);
          plan.actions.push({ type: 'merge', key: group.key, keep: match.occ, remove: occ });
          plan.removals.set(occKey(occ), occ);
        } else {
          // Keep an ID this run already assigned (a rename); otherwise the keeper's own.
          const assignedId = match.event.id !== match.occ.event.id ? match.event.id : null;
          match.event = mergeEvents(occ.event, match.event);
          if (assignedId) match.event = { ...match.event, id: assignedId };
          plan.actions.push({ type: 'merge', key: group.key, keep: occ, remove: match.occ });
          plan.removals.set(occKey(match.occ), match.occ);
          plan.updates.delete(occKey(match.occ));
          match.occ = occ;
        }
      } else if (survivors.length === 0) {
        survivors.push({ occ, event: occ.event });
        continue;
      } else {
        const to = uniqueId(occ.event.id, dayDate(occ), taken);
        taken.add(eventIdKey(to));
        const event = { ...occ.event, id: to };
        plan.actions.push({ type: 'rename', key: group.key, occurrence: occ, from: occ.event.id, to });
        survivors.push({ occ, event });
      }
    }
    for (const s of survivors) {
      if (!isDeepStrictEqual(s.event, s.occ.event)) plan.updates.set(occKey(s.occ), { occurrence: s.occ, event: s.event });
    }
  }
  return plan;
}

// ── Applying: surgical text edits so untouched bytes stay untouched ──

interface SpanNode {
  start: number;
  end: number; // exclusive
  items?: SpanNode[];
  props?: Map<string, SpanNode>;
}

/** Minimal JSON parser that records where every value starts and ends. */
export function parseSpans(text: string): SpanNode {
  let i = 0;
  const ws = () => {
    while (i < text.length && /\s/.test(text[i])) i++;
  };
  const str = (): string => {
    const start = i;
    i++; // opening quote
    while (text[i] !== '"') {
      if (i >= text.length) throw new Error('Unterminated string');
      i += text[i] === '\\' ? 2 : 1;
    }
    i++;
    return JSON.parse(text.slice(start, i));
  };
  const value = (): SpanNode => {
    ws();
    const start = i;
    const c = text[i];
    if (c === '{') {
      i++;
      const props = new Map<string, SpanNode>();
      ws();
      if (text[i] === '}') {
        i++;
        return { start, end: i, props };
      }
      for (;;) {
        ws();
        const key = str();
        ws();
        if (text[i++] !== ':') throw new Error(`Expected ':' at ${i - 1}`);
        props.set(key, value());
        ws();
        const d = text[i++];
        if (d === '}') return { start, end: i, props };
        if (d !== ',') throw new Error(`Expected ',' or '}' at ${i - 1}`);
      }
    }
    if (c === '[') {
      i++;
      const items: SpanNode[] = [];
      ws();
      if (text[i] === ']') {
        i++;
        return { start, end: i, items };
      }
      for (;;) {
        items.push(value());
        ws();
        const d = text[i++];
        if (d === ']') return { start, end: i, items };
        if (d !== ',') throw new Error(`Expected ',' or ']' at ${i - 1}`);
      }
    }
    if (c === '"') {
      str();
      return { start, end: i };
    }
    while (i < text.length && !/[\s,\]}]/.test(text[i])) i++;
    if (i === start) throw new Error(`Unexpected character at ${i}`);
    return { start, end: i };
  };
  const root = value();
  ws();
  if (i !== text.length) throw new Error(`Trailing content at ${i}`);
  return root;
}

/** 1-based line of the event at `index` in `text`, for error annotations. */
export function lineOfEvent(text: string, file: string, index: number[]): number {
  try {
    const node = eventNode(parseSpans(text), file, index);
    return text.slice(0, node.start).split('\n').length;
  } catch {
    return 1;
  }
}

function eventsArrayNode(root: SpanNode, file: string, index: number[]): SpanNode {
  if (file === 'timeline.json') {
    const events = root.items?.[index[0]]?.props?.get('events');
    if (!events?.items) throw new Error(`No events array at ${file}#${index[0]}`);
    return events;
  }
  if (!root.items) throw new Error(`${file} is not an array`);
  return root;
}

function eventNode(root: SpanNode, file: string, index: number[]): SpanNode {
  const arr = eventsArrayNode(root, file, index);
  const node = arr.items![index[index.length - 1]];
  if (!node) throw new Error(`No event at ${file}#${index.join('.')}`);
  return node;
}

function lineIndent(text: string, pos: number): string {
  const lineStart = text.lastIndexOf('\n', pos - 1) + 1;
  const m = text.slice(lineStart, pos).match(/^[ \t]*/);
  return m ? m[0] : '';
}

function serialise(ev: EventObject, indent: string): string {
  return JSON.stringify(ev, null, 2).split('\n').join(`\n${indent}`);
}

/**
 * Edit one file. `updates` and `removals` are keyed by the event's index in its
 * events array. Only the touched events change; the result is re-parsed and
 * compared with the intended value, and an Error is thrown on any mismatch.
 */
export function editFile(
  text: string,
  file: string,
  updates: Map<string, { index: number[]; event: EventObject }>,
  removals: Map<string, { index: number[] }>,
): string {
  const root = parseSpans(text);
  const expected = JSON.parse(text);

  // Group by events array (the era for timeline.json, the root for a partition).
  const arrays = new Map<string, { node: SpanNode; upd: Map<number, EventObject>; rm: Set<number>; eraIdx: number | null }>();
  const arrayFor = (index: number[]) => {
    const k = file === 'timeline.json' ? String(index[0]) : 'root';
    let a = arrays.get(k);
    if (!a) {
      a = { node: eventsArrayNode(root, file, index), upd: new Map(), rm: new Set(), eraIdx: file === 'timeline.json' ? index[0] : null };
      arrays.set(k, a);
    }
    return a;
  };
  for (const { index, event } of updates.values()) arrayFor(index).upd.set(index[index.length - 1], event);
  for (const { index } of removals.values()) arrayFor(index).rm.add(index[index.length - 1]);

  const edits: { start: number; end: number; text: string }[] = [];
  const emptiedEras = new Set<number>();
  for (const a of arrays.values()) {
    const items = a.node.items!;
    const targetArr: Json[] = a.eraIdx === null ? expected : expected[a.eraIdx].events;
    // Build the expected value.
    const nextExpected: Json[] = [];
    targetArr.forEach((ev, i) => {
      if (a.rm.has(i)) return;
      nextExpected.push(a.upd.get(i) ?? ev);
    });
    targetArr.splice(0, targetArr.length, ...nextExpected);

    const pieceOf = (i: number) => {
      const node = items[i];
      const upd = a.upd.get(i);
      if (!upd) return text.slice(node.start, node.end);
      const orig = JSON.parse(text.slice(node.start, node.end)) as EventObject;
      const changed = Object.keys({ ...orig, ...upd }).filter((k) => !isDeepStrictEqual(orig[k], upd[k]));
      const idNode = node.props?.get('id');
      if (changed.length === 1 && changed[0] === 'id' && idNode) {
        // A rename: change the ID string only.
        return text.slice(node.start, idNode.start) + JSON.stringify(upd.id) + text.slice(idNode.end, node.end);
      }
      return serialise(upd, lineIndent(text, node.start));
    };

    const inner = rebuildArrayInner(text, a.node, a.rm, pieceOf);
    if (a.eraIdx !== null && items.length > 0 && a.rm.size === items.length) emptiedEras.add(a.eraIdx);
    edits.push({ start: a.node.start + 1, end: a.node.end - 1, text: inner });
  }

  let out = text;
  for (const e of edits.sort((x, y) => y.start - x.start)) out = out.slice(0, e.start) + e.text + out.slice(e.end);

  // An era whose every event was a duplicate of a partition event would render
  // as an empty heading: drop it.
  if (emptiedEras.size > 0) {
    const rootNode = parseSpans(out);
    const current = out;
    const inner = rebuildArrayInner(current, rootNode, emptiedEras, (i) => current.slice(rootNode.items![i].start, rootNode.items![i].end));
    out = out.slice(0, rootNode.start + 1) + inner + out.slice(rootNode.end - 1);
    (expected as Json[]).splice(0, (expected as Json[]).length, ...(expected as Json[]).filter((_, i) => !emptiedEras.has(i)));
  }

  const reparsed = JSON.parse(out);
  if (!isDeepStrictEqual(reparsed, expected)) throw new Error(`Edit of ${file} does not round-trip`);
  return out;
}

/** Text between `[` and `]` of `node` with the `rm` elements gone; separators and the rest kept verbatim. */
function rebuildArrayInner(text: string, node: SpanNode, rm: Set<number>, pieceOf: (i: number) => string): string {
  const items = node.items!;
  const kept = items.map((_, i) => i).filter((i) => !rm.has(i));
  if (kept.length === 0) return '';
  let inner = text.slice(node.start + 1, items[0].start);
  kept.forEach((i, n) => {
    if (n > 0) inner += text.slice(items[i - 1].end, items[i].start);
    inner += pieceOf(i);
  });
  return inner + text.slice(items[items.length - 1].end, node.end - 1);
}

/** Write a plan for one tracker. Returns the files changed (relative to dataDir). */
export function applyPlan(dataDir: string, plan: DedupePlan, opts: { dryRun?: boolean } = {}): string[] {
  const byFile = new Map<string, { upd: Map<string, { index: number[]; event: EventObject }>; rm: Map<string, { index: number[] }> }>();
  const entry = (file: string) => {
    let e = byFile.get(file);
    if (!e) byFile.set(file, (e = { upd: new Map(), rm: new Map() }));
    return e;
  };
  for (const [k, { occurrence, event }] of plan.updates) entry(occurrence.file).upd.set(k, { index: occurrence.index, event });
  for (const [k, occ] of plan.removals) entry(occ.file).rm.set(k, { index: occ.index });

  const changed: string[] = [];
  for (const [file, { upd, rm }] of [...byFile.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const fp = path.join(dataDir, file);
    const before = fs.readFileSync(fp, 'utf8');
    const after = editFile(before, file, upd, rm);
    if (after === before) continue;
    changed.push(file);
    if (!opts.dryRun) fs.writeFileSync(fp, after);
  }
  return changed;
}
