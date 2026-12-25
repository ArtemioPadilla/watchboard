/**
 * ontology/explorer-view.ts — the graph explorer's client-side logic, pure:
 * search over the index, filters, the URL state, which connections are drawn
 * and where, the timeline strip, the story-arc lanes and the links a node
 * leads to.
 *
 * Imported by the island (src/components/islands/GraphExplorer/) and by
 * explorer.ts, so it imports nothing at runtime: the island must not pull the
 * graph builder or the corpus readers into the browser.
 *
 * URL state (ADR-0001: one format, unknown or invalid values ignored, every
 * key written is read back — tested): `node=e:Q30` (e entity, t tracker, h
 * happening), `with=e:Q159` (the connection whose facts are open),
 * `view=network|list|arcs` (`list`: every connection, under the drawing),
 * `topic`, `type` (event-type group), `period=30d|90d|1y`, `arc`. A change of
 * node or connection is a new history entry so Back returns to the previous
 * one; filters replace the current one.
 */
import type {
  ExplorerArc,
  ExplorerEvent,
  ExplorerNeighbour,
  ExplorerRow,
  ExplorerRowsFile,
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
  /** The connection whose facts are open. */
  with?: NodeRef;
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
  const other = parseNodeRef(p.get('with'));
  if (node && other) state.with = other;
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
  if (state.with) p.set('with', nodeRefString(state.with));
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
  for (const k of ['node', 'with', 'view', 'topic', 'type', 'period', 'arc']) p.delete(k);
  for (const [k, v] of encodeExplorerState(state)) p.set(k, v);
  // ':' needs no escaping in a query; `node=e:Q30` reads better than `e%3AQ30` in a shared link.
  const q = p.toString().replace(/%3A/gi, ':');
  return `${current.pathname}${q ? `?${q}` : ''}${current.hash ?? ''}`;
}

/** Whether going from `a` to `b` is a navigation (new history entry) rather than a filter change. */
export function isNavigation(a: ExplorerState, b: ExplorerState): boolean {
  const ref = (s: ExplorerState) => [s.node, s.with].map((n) => (n ? nodeRefString(n) : '')).join(' ');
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

/** The type group of a vocabulary type id (`conflict.assault` → `conflict`). */
export const typeGroup = (typeId: string): string => typeId.split('.')[0];

/** A filter other than "everything". */
export const isFiltered = (f: Filters): boolean => !!(f.topic || f.type || f.period !== 'all');

/** The events of the node that pass the filters: all of them are looked at, not the ones on the screen. */
export function matchingRows(file: ExplorerRowsFile, f: Filters, topicsOf: (slug: string) => readonly string[], asOf: string): ExplorerRow[] {
  const start = periodStart(f.period, asOf);
  const from = start === null ? null : Date.parse(`${start}T00:00:00Z`) / DAY_MS;
  const type = f.type ? file.types.indexOf(f.type) : null;
  const trackers = file.trackers.map((slug) => !f.topic || topicsOf(slug).includes(f.topic));
  return file.rows.filter(([, day, tr, ty]) => trackers[tr] && (type === null || ty === type) && (from === null || (day !== null && day >= from)));
}

/** The connections those events hold, each counted over them alone. */
export function countedNeighbours(neighbours: ExplorerNeighbour[], file: ExplorerRowsFile, rows: ExplorerRow[]): ExplorerNeighbour[] {
  const count = new Map<string, number>();
  for (const [, , , , w] of rows) for (const i of w) count.set(file.neighbours[i], (count.get(file.neighbours[i]) ?? 0) + 1);
  return neighbours.flatMap((n) => {
    const events = count.get(nodeRefString(n));
    if (!events) return [];
    return [{ ...n, w: events, ev: n.k === 'h' ? n.ev : { events } }];
  });
}

/** The events that tie the node to `other`. */
export function rowsWith(file: ExplorerRowsFile, rows: ExplorerRow[], other: NodeRef): ExplorerRow[] {
  const at = file.neighbours.indexOf(nodeRefString(other));
  return at < 0 ? [] : rows.filter((r) => r[4].includes(at));
}

// ── Which connections, and in what order ──

export const GROUPS = ['person', 'group', 't', 'place', 'h'] as const;
export type NeighbourGroup = (typeof GROUPS)[number];

export function groupOf(n: Pick<ExplorerNeighbour, 'k' | 's'>): NeighbourGroup {
  if (n.k !== 'e') return n.k;
  return n.s === 'person' ? 'person' : n.s === 'organization' || n.s === 'armed_group' ? 'group' : 'place';
}

const byWeight = (a: ExplorerNeighbour, b: ExplorerNeighbour): number => b.w - a.w || a.id.localeCompare(b.id);

/** Neighbours by group (people, groups, topics, places, shared facts), each strongest first. */
export function groupNeighbours(list: ExplorerNeighbour[]): Array<{ group: NeighbourGroup; items: ExplorerNeighbour[] }> {
  return GROUPS.map((group) => ({ group, items: list.filter((n) => groupOf(n) === group).sort(byWeight) })).filter((g) => g.items.length > 0);
}

/** Connections drawn; the rest are one press away. */
export const DRAWN = 8;
/** Named together fewer times than this is a coincidence: it never takes the place of a real link. */
const REAL_LINK = 3;

/**
 * The connections the drawing shows, in two columns: topics on the left,
 * names on the right. People go before groups and groups before places: ranked
 * by count alone every network was the same handful of countries.
 */
export function drawnNeighbours(list: ExplorerNeighbour[]): { left: ExplorerNeighbour[]; right: ExplorerNeighbour[] } {
  const rank = (n: ExplorerNeighbour): number => GROUPS.indexOf(groupOf(n)) + (n.w < REAL_LINK ? GROUPS.length : 0);
  const topics = list.filter((n) => n.k === 't').sort(byWeight);
  const names = list.filter((n) => n.k === 'e').sort((a, b) => rank(a) - rank(b) || byWeight(a, b));
  const half = DRAWN / 2;
  const left = topics.slice(0, Math.max(half, DRAWN - names.length));
  const right = names.slice(0, DRAWN - left.length);
  // Even columns: with one topic, the last names cross to its side.
  while (right.length > left.length + 1) left.push(right.pop()!);
  while (left.length > right.length + 1) right.push(left.pop()!);
  return { left, right };
}

export interface DrawnNode { n: ExplorerNeighbour; side: 'left' | 'right'; row: number }

/** Rows of the drawing, in rem: the node's own row stands between the upper and the lower ones, so no name meets its name. */
export const ROW = 5;
export const CENTRE_ROW = 5.5;
/** From the edge of a row to the middle of its dot. */
const DOT = 0.75;

export interface NetworkLayout {
  nodes: Array<DrawnNode & { upper: boolean; x: number; y: number }>;
  upper: number;
  lower: number;
  height: number;
  centre: { x: number; y: number };
}

/** Where each connection stands: `x` in % of the width, `y` in rem. Names sit on the side of their dot the lines do not come from. */
export function networkLayout(list: ExplorerNeighbour[]): NetworkLayout {
  const { left, right } = drawnNeighbours(list);
  const rows = Math.max(left.length, right.length);
  const upper = Math.ceil(rows / 2);
  const lower = rows - upper;
  const place = (items: ExplorerNeighbour[], side: 'left' | 'right') =>
    items.map((n, row) => ({ n, side, row, upper: row < upper, x: side === 'left' ? 25 : 75, y: row < upper ? (row + 1) * ROW - DOT : row * ROW + CENTRE_ROW + DOT }));
  return {
    nodes: [...place(left, 'left'), ...place(right, 'right')],
    upper,
    lower,
    height: rows * ROW + CENTRE_ROW,
    centre: { x: 50, y: upper * ROW + 2 },
  };
}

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

/** What a list says of an event: its title and page in Spanish where they exist (plan 8.4), else the English ones, marked. */
export function eventText(e: Pick<ExplorerEvent, 'tr' | 'p' | 'ti' | 'te' | 'es'>, locale: ExplorerLocale, base = '/'): { title: string; lang?: 'en'; href?: string; hrefLang?: 'en' } {
  const own = locale === 'es' ? e.te : undefined;
  const page = locale === 'es' && e.es ? 'es/' : '';
  return {
    title: own ?? e.ti,
    ...(locale === 'en' || own ? {} : { lang: 'en' as const }),
    ...(e.p ? { href: `${withSlash(base)}${page}${e.tr}/events/${e.p}/`, ...(locale === 'en' || page ? {} : { hrefLang: 'en' as const }) } : {}),
  };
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

/** The node's events as numbers, and the file that holds the event of a number. */
export const rowsDataPath = (node: NodeRef, base = '/'): string => nodeDataPath(node, base).replace('/nodes/', '/rows/');
export const eventsDataPath = (file: number, base = '/'): string => `${withSlash(base)}api/v1/graph/explorer/events/${file}.json`;
