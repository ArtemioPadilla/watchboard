/**
 * ontology/explorer-view.ts — the graph explorer's client-side logic, pure:
 * search over the index, filters, the URL state, the ego-network layout, the
 * timeline strip, the story-arc lanes and the links a node leads to.
 *
 * Imported by the island (src/components/islands/GraphExplorer/) and by
 * explorer.ts, so it imports nothing at runtime: the island must not pull the
 * graph builder or the corpus readers into the browser.
 *
 * URL state (ADR-0001: one format, unknown or invalid values ignored, every
 * key written is read back — tested): `node=e:Q30` (e entity, t tracker, h
 * happening), `view=network|list|arcs`, `topic`, `type` (event-type group),
 * `period=30d|90d|1y`, `arc`. A change of node is a new history entry so Back
 * returns to the previous node; filters replace the current one.
 */
import type {
  ExplorerArc,
  ExplorerEvent,
  ExplorerNeighbour,
  ExplorerNodeFile,
  LocalLabels,
  NodeKind,
  SearchEntry,
} from './explorer';

// ── Names ──

/** Lowercase, diacritics folded, single spaces (graph.ts `foldName`). */
export function fold(s: string): string {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

const ARTICLES = /^(?:the|los|las|la|el|les|le|l|os|as|o|a|die|der|das) /;

/**
 * How names are compared in the explorer's search: folded, dots and
 * apostrophes dropped ("U.S." = "us"), other punctuation a space, a leading
 * article dropped ("the United States" = "united states").
 */
export function searchKey(s: string): string {
  return fold(s)
    .replace(/[.'\u2019`"]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(ARTICLES, '');
}

export type ExplorerLocale = 'en' | 'es' | 'fr' | 'pt';

/** A node's label in `locale`, English when there is none. */
export function labelIn(item: { l: string; L?: LocalLabels }, locale: ExplorerLocale): string {
  if (locale === 'en') return item.l;
  return item.L?.[locale] ?? item.l;
}

/** True when the label shown in `locale` is the English one (so it is marked `lang="en"`). */
export function labelIsEnglish(item: { l: string; L?: LocalLabels }, locale: ExplorerLocale): boolean {
  return locale !== 'en' && !item.L?.[locale];
}

// ── Search ──

export interface SearchHit {
  entry: SearchEntry;
  score: number;
}

/**
 * Entries matching `query` in any of their names, best first: an exact name,
 * then a name that starts with the query, then a word that does, then a name
 * containing it; ties by weight (facts or events). Empty for a query shorter
 * than two characters.
 */
export function searchNodes(nodes: SearchEntry[], query: string, locale: ExplorerLocale, limit = 8): SearchHit[] {
  const q = searchKey(query);
  if (q.length < 2) return [];
  const hits: SearchHit[] = [];
  for (const entry of nodes) {
    const shown = searchKey(labelIn(entry, locale));
    const names = [shown, searchKey(entry.l), ...Object.values(entry.L ?? {}).map((x) => searchKey(x ?? '')), ...(entry.n ?? [])];
    let best = 0;
    for (const [i, name] of names.entries()) {
      if (!name) continue;
      // The label the reader sees counts a little more than an alias.
      const bonus = i === 0 ? 5 : 0;
      let s = 0;
      if (name === q) s = 100;
      else if (name.startsWith(q)) s = 80;
      else if (name.includes(` ${q}`)) s = 60;
      else if (q.length >= 3 && name.includes(q)) s = 30;
      if (s) best = Math.max(best, s + bonus);
    }
    if (best) hits.push({ entry, score: best });
  }
  return hits
    .sort((a, b) => b.score - a.score || b.entry.w - a.entry.w || a.entry.id.localeCompare(b.entry.id))
    .slice(0, limit);
}

// ── URL state ──

export const VIEWS = ['network', 'list', 'arcs'] as const;
export type ExplorerView = (typeof VIEWS)[number];
export const PERIODS = ['all', '30d', '90d', '1y'] as const;
export type Period = (typeof PERIODS)[number];

export interface NodeRef {
  k: NodeKind;
  id: string;
}

export interface ExplorerState {
  node?: NodeRef;
  view: ExplorerView;
  topic?: string;
  type?: string;
  period: Period;
  arc?: string;
}

export const DEFAULT_STATE: ExplorerState = { view: 'network', period: 'all' };

const NODE_ID = /^[A-Za-z0-9_-]{1,120}$/;
const KEBAB = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const ARC_ID = /^[a-z0-9-]{1,80}\/[A-Za-z0-9_.:-]{1,200}$/;

export function parseNodeRef(raw: string | null | undefined): NodeRef | undefined {
  if (!raw) return undefined;
  const m = /^([eth]):(.+)$/.exec(raw);
  if (!m || !NODE_ID.test(m[2])) return undefined;
  return { k: m[1] as NodeKind, id: m[2] };
}

export const nodeRefString = (n: NodeRef): string => `${n.k}:${n.id}`;

export function decodeExplorerState(search: string | URLSearchParams): ExplorerState {
  const p = typeof search === 'string' ? new URLSearchParams(search) : search;
  const state: ExplorerState = { ...DEFAULT_STATE };
  const node = parseNodeRef(p.get('node'));
  if (node) state.node = node;
  const view = p.get('view');
  if (view && (VIEWS as readonly string[]).includes(view)) state.view = view as ExplorerView;
  const period = p.get('period');
  if (period && (PERIODS as readonly string[]).includes(period)) state.period = period as Period;
  const topic = p.get('topic');
  if (topic && KEBAB.test(topic)) state.topic = topic;
  const type = p.get('type');
  if (type && KEBAB.test(type)) state.type = type;
  const arc = p.get('arc');
  if (arc && ARC_ID.test(arc)) state.arc = arc;
  return state;
}

/** Only what differs from the default is written. */
export function encodeExplorerState(state: ExplorerState): URLSearchParams {
  const p = new URLSearchParams();
  if (state.node) p.set('node', nodeRefString(state.node));
  if (state.view !== DEFAULT_STATE.view) p.set('view', state.view);
  if (state.topic) p.set('topic', state.topic);
  if (state.type) p.set('type', state.type);
  if (state.period !== DEFAULT_STATE.period) p.set('period', state.period);
  if (state.arc) p.set('arc', state.arc);
  return p;
}

/** `pathname?query#hash` for `state`, other query keys left as they were. */
export function explorerUrl(state: ExplorerState, current: { pathname: string; search: string; hash?: string }): string {
  const p = new URLSearchParams(current.search);
  for (const k of ['node', 'view', 'topic', 'type', 'period', 'arc']) p.delete(k);
  for (const [k, v] of encodeExplorerState(state)) p.set(k, v);
  // ':' needs no escaping in a query; `node=e:Q30` reads better than `e%3AQ30` in a shared link.
  const q = p.toString().replace(/%3A/gi, ':');
  return `${current.pathname}${q ? `?${q}` : ''}${current.hash ?? ''}`;
}

/** Whether going from `a` to `b` is a navigation (new history entry) rather than a filter change. */
export function isNavigation(a: ExplorerState, b: ExplorerState): boolean {
  const ref = (s: ExplorerState) => (s.node ? nodeRefString(s.node) : '');
  return ref(a) !== ref(b) || a.view !== b.view || (a.arc ?? '') !== (b.arc ?? '');
}

// ── Filters ──

const DAY_MS = 864e5;

/** First day of the period ending on `asOf`; null for `all`. */
export function periodStart(period: Period, asOf: string): string | null {
  const days = period === '30d' ? 30 : period === '90d' ? 90 : period === '1y' ? 365 : 0;
  if (!days) return null;
  return new Date(Date.parse(`${asOf}T00:00:00Z`) - days * DAY_MS).toISOString().slice(0, 10);
}

export interface Filters {
  topic?: string;
  type?: string;
  period: Period;
}

/** A neighbour's topics: its own, or for a tracker those of the file's tracker map. */
export function neighbourTopics(n: ExplorerNeighbour, file: Pick<ExplorerNodeFile, 'trackers'>): string[] {
  if (n.k === 't') return file.trackers[n.id]?.topics ?? [];
  return n.topics ?? [];
}

export function filterNeighbours(file: ExplorerNodeFile, f: Filters, asOf: string): ExplorerNeighbour[] {
  const start = periodStart(f.period, asOf);
  return file.neighbours.filter((n) => {
    if (f.topic && !neighbourTopics(n, file).includes(f.topic)) return false;
    if (start && (!n.last || n.last < start)) return false;
    return true;
  });
}

/** The type group of a vocabulary type id (`conflict.assault` → `conflict`). */
export const typeGroup = (typeId: string): string => typeId.split('.')[0];

export function filterEvents(file: Pick<ExplorerNodeFile, 'events' | 'trackers'>, f: Filters, asOf: string): ExplorerEvent[] {
  const start = periodStart(f.period, asOf);
  return file.events.filter((e) => {
    if (f.type && typeGroup(e.ty) !== f.type) return false;
    if (start && (!e.d || e.d < start)) return false;
    if (f.topic && !(file.trackers[e.tr]?.topics ?? []).includes(f.topic)) return false;
    return true;
  });
}

/** The topics and type groups the node's file actually has, so filters never offer an empty choice. */
export function availableFilters(file: ExplorerNodeFile): { topics: string[]; types: string[] } {
  const topics = new Set<string>();
  for (const n of file.neighbours) for (const t of neighbourTopics(n, file)) topics.add(t);
  for (const e of file.events) for (const t of file.trackers[e.tr]?.topics ?? []) topics.add(t);
  const types = new Set(file.events.map((e) => typeGroup(e.ty)));
  return { topics: [...topics].sort(), types: [...types].sort() };
}

export const KIND_ORDER: NodeKind[] = ['t', 'e', 'h'];

/** Neighbours grouped by kind (trackers, entities, happenings), each strongest first. */
export function groupNeighbours(list: ExplorerNeighbour[]): Array<{ k: NodeKind; items: ExplorerNeighbour[] }> {
  return KIND_ORDER.map((k) => ({
    k,
    items: list.filter((n) => n.k === k).sort((a, b) => b.w - a.w || a.id.localeCompare(b.id)),
  })).filter((g) => g.items.length > 0);
}

// ── Ego-network layout ──

export interface LaidOutNode {
  n: ExplorerNeighbour;
  x: number;
  y: number;
  r: number;
  /** Label anchor: which side of the node the label sits on. */
  anchor: 'start' | 'end' | 'middle';
}

/**
 * The focused node in the centre and its neighbours around it: one sector
 * per kind (trackers, entities, happenings, sized by how many there are),
 * stronger evidence closer to the centre and drawn larger. Deterministic: the
 * same file always draws the same picture, and nothing animates.
 */
export function egoLayout(list: ExplorerNeighbour[], width: number, height: number): LaidOutNode[] {
  const groups = groupNeighbours(list);
  const total = groups.reduce((s, g) => s + g.items.length, 0);
  if (total === 0) return [];
  const cx = width / 2;
  const cy = height / 2;
  // An ellipse that leaves room for labels on the sides and above/below.
  const rx = Math.max(width / 2 - 140, 80);
  const ry = Math.max(height / 2 - 44, 60);
  const step = (2 * Math.PI) / total;
  const placed: Array<LaidOutNode & { box: [number, number, number, number] }> = [];
  const overlaps = (b: [number, number, number, number]) =>
    placed.some((p) => b[0] < p.box[2] && b[2] > p.box[0] && b[1] < p.box[3] && b[3] > p.box[1]);
  let angle = -Math.PI / 2;
  for (const g of groups) {
    const maxW = Math.max(...g.items.map((n) => n.w), 1);
    for (const [i, n] of g.items.entries()) {
      const strength = Math.sqrt(Math.max(n.w, 0) / maxW);
      const a = angle + step * (i + 0.5);
      const cos = Math.cos(a);
      const sin = Math.sin(a);
      const r = Math.round((5 + strength * 9) * 10) / 10;
      const anchor: LaidOutNode['anchor'] = Math.abs(cos) < 0.2 ? 'middle' : cos > 0 ? 'start' : 'end';
      // Label box estimate (12 px text, ~6.5 px a character, at most LABEL_CHARS shown).
      const textW = Math.min(n.l.length, LABEL_CHARS) * 6.5;
      const boxAt = (x: number, y: number): [number, number, number, number] => {
        const x0 = anchor === 'start' ? x - r : anchor === 'end' ? x - r - 4 - textW : x - textW / 2;
        const x1 = anchor === 'start' ? x + r + 4 + textW : anchor === 'end' ? x + r : x + textW / 2;
        return [x0, y - r - 14, x1, y + r + 14];
      };
      // Stronger evidence closer in; alternate two rings, then step outwards while the label would collide.
      let k = 0.5 + (1 - strength) * 0.38 + (i % 2) * 0.12;
      let x = cx + cos * rx * k;
      let y = cy + sin * ry * k;
      for (let tries = 0; tries < 4 && overlaps(boxAt(x, y)) && k < 1.1; tries++) {
        k += 0.09;
        x = cx + cos * rx * k;
        y = cy + sin * ry * k;
      }
      // Keep the label itself on the canvas, not only the dot.
      const left = anchor === 'end' ? r + 6 + textW : anchor === 'middle' ? textW / 2 + 2 : r + 2;
      const right = anchor === 'start' ? width - r - 6 - textW : anchor === 'middle' ? width - textW / 2 - 2 : width - r - 2;
      x = Math.min(Math.max(x, left), right);
      y = Math.min(Math.max(y, r + 16), height - r - 16);
      placed.push({ n, x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10, r, anchor, box: boxAt(x, y) });
    }
    angle += step * g.items.length;
  }
  return placed.map(({ box: _box, ...p }) => p);
}

/** Characters of a label drawn on the canvas before it is cut with "…". */
export const LABEL_CHARS = 24;

// ── Timeline strip ──

export interface StripBin {
  key: string;
  count: number;
}

/**
 * Bins for the node's event strip: months from the first to `asOf`'s month
 * when that is at most `maxMonths` long, else years (a history tracker's
 * events run over decades).
 */
export function timelineBins(months: Record<string, number>, asOf: string, maxMonths = 36): { unit: 'month' | 'year'; bins: StripBin[]; max: number; earlier: number } {
  const keys = Object.keys(months).filter((k) => /^\d{4}-\d{2}$/.test(k)).sort();
  if (keys.length === 0) return { unit: 'month', bins: [], max: 0, earlier: 0 };
  const last = asOf.slice(0, 7) > keys[keys.length - 1] ? asOf.slice(0, 7) : keys[keys.length - 1];
  const monthIndex = (k: string) => Number(k.slice(0, 4)) * 12 + Number(k.slice(5)) - 1;
  const total = keys.reduce((s, k) => s + months[k], 0);
  const windowStart = monthIndex(last) - maxMonths + 1;
  const recent = keys.filter((k) => monthIndex(k) >= windowStart).reduce((s, k) => s + months[k], 0);
  const firstIndex = monthIndex(keys[0]);
  // Months when the node's story is recent (most events in the last maxMonths),
  // years when it is history; a handful of old outliers go to `earlier`.
  if (recent / total >= 0.8) {
    const start = Math.max(firstIndex, monthIndex(keys.find((k) => monthIndex(k) >= windowStart)!));
    const bins: StripBin[] = [];
    for (let i = start; i <= monthIndex(last); i++) {
      const key = `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`;
      bins.push({ key, count: months[key] ?? 0 });
    }
    return { unit: 'month', bins, max: Math.max(...bins.map((b) => b.count)), earlier: total - recent };
  }
  const years = new Map<string, number>();
  for (const k of keys) years.set(k.slice(0, 4), (years.get(k.slice(0, 4)) ?? 0) + months[k]);
  const y0 = Number(keys[0].slice(0, 4));
  const y1 = Number(last.slice(0, 4));
  // Centuries of history would make bars a pixel wide: then only the years that have events.
  const dense = y1 - y0 + 1 <= 60;
  const bins: StripBin[] = [];
  for (let y = y0; y <= y1; y++) {
    const key = String(y);
    if (dense || years.has(key)) bins.push({ key, count: years.get(key) ?? 0 });
  }
  return { unit: 'year', bins, max: Math.max(...bins.map((b) => b.count)), earlier: 0 };
}

// ── Story arcs ──

export interface ArcLayout {
  lanes: string[];
  points: Array<{ i: number; lane: number; x: number; y: number }>;
  links: Array<{ from: number; to: number; kind: string }>;
  ticks: Array<{ x: number; label: string; anchor: 'start' | 'end' | 'middle' }>;
}

/**
 * One lane per tracker (in order of first appearance), steps placed on a
 * shared time axis, and the link of each step to the step it follows.
 */
export function arcLayout(arc: ExplorerArc, width: number, laneHeight = 56, pad = 24): ArcLayout {
  const lanes: string[] = [];
  for (const s of arc.steps) if (!lanes.includes(s.tr)) lanes.push(s.tr);
  const t0 = Date.parse(`${arc.start}T00:00:00Z`);
  const t1 = Date.parse(`${arc.end}T00:00:00Z`);
  const spanMs = Math.max(t1 - t0, DAY_MS);
  const inner = Math.max(width - pad * 2, 1);
  const seen = new Map<string, number>();
  const points = arc.steps.map((s, i) => {
    const lane = lanes.indexOf(s.tr);
    const base = pad + ((Date.parse(`${s.d}T00:00:00Z`) - t0) / spanMs) * inner;
    // Same day, same lane: nudge so two dots never sit on each other.
    const k = `${lane}|${s.d}`;
    const n = seen.get(k) ?? 0;
    seen.set(k, n + 1);
    const x = base + n * 10 <= width - pad ? base + n * 10 : base - n * 10;
    return { i, lane, x: Math.round(x), y: lane * laneHeight + laneHeight / 2 };
  });
  const index = new Map(arc.steps.map((s, i) => [`${s.tr}/${s.e}`, i]));
  const links = arc.steps.flatMap((s, i) => {
    const from = s.link ? index.get(s.link.to) : undefined;
    return from === undefined ? [] : [{ from, to: i, kind: s.link!.kind }];
  });
  const days = Math.round(spanMs / DAY_MS);
  const ticks = [arc.start, ...(days > 2 ? [new Date(t0 + spanMs / 2).toISOString().slice(0, 10)] : []), arc.end]
    .filter((d, i, a) => a.indexOf(d) === i)
    .map((d, i, a) => ({
      x: Math.round(pad + ((Date.parse(`${d}T00:00:00Z`) - t0) / spanMs) * inner),
      label: d,
      anchor: (i === 0 ? 'start' : i === a.length - 1 ? 'end' : 'middle') as 'start' | 'end' | 'middle',
    }));
  return { lanes, points, links, ticks };
}

/** Arcs that involve the focused node: its listed arc ids, or every arc when none is focused. */
export function arcsForNode(arcs: ExplorerArc[], ids: string[] | undefined): ExplorerArc[] {
  if (!ids) return arcs;
  const set = new Set(ids);
  return arcs.filter((a) => set.has(a.id));
}

// ── Links ──

const withSlash = (base: string) => (base.endsWith('/') ? base : `${base}/`);

export function trackerPagePath(slug: string, locale: ExplorerLocale, base = '/'): string {
  return `${withSlash(base)}${locale === 'en' ? '' : `${locale}/`}${slug}/`;
}

/** Entity pages exist in English and Spanish (entity-path.ts). */
export function entityPagePath(id: string, locale: ExplorerLocale, base = '/'): string {
  return `${withSlash(base)}${locale === 'es' ? 'es/' : ''}entity/${encodeURIComponent(id)}/`;
}

/** Event pages exist in English only. */
export function eventPagePath(tracker: string, slug: string, base = '/'): string {
  return `${withSlash(base)}${tracker}/events/${slug}/`;
}

/** The explorer page in `locale` (English and Spanish exist), focused on `node`. */
export function explorerPagePath(locale: ExplorerLocale, base = '/', node?: NodeRef): string {
  const path = `${withSlash(base)}${locale === 'es' ? 'es/' : ''}graph/`;
  return node ? `${path}?node=${encodeURIComponent(nodeRefString(node)).replace(/%3A/gi, ':')}` : path;
}

/** The node's file under /api/v1/graph/explorer/. */
export function nodeDataPath(node: NodeRef, base = '/'): string {
  return `${withSlash(base)}api/v1/graph/explorer/nodes/${node.k}/${encodeURIComponent(node.id)}.json`;
}
