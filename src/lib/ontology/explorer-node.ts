/**
 * ontology/explorer-node.ts — read the corpus with node:fs and write the
 * graph explorer's files (explorer.ts) under public/api/v1/graph/explorer/.
 * Called once by scripts/generate-api.ts with the graph it already built.
 *
 * Events are dated exactly as entity-pages-node.ts dates them (timeline.json
 * eras first, then the daily partitions, a year-less `year` completed from
 * the file name), so every event link points at a page the build creates.
 *
 * Offices (dated statements, plan phase 6): the ones a person holds today,
 * from statements-node.ts `officesHeld`, with their source. Titles and links
 * are Spanish where the translation exists (event-link.ts, plan 8.4), as on
 * the entity pages.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { resolveEventDate } from '../timeline-utils';
import { urlKey } from '../coverage/cluster';
import { eventTitle, hasSpanishPage } from '../event-link';
import { topicName } from '../local-text';
import { officesHeld } from './statements-node';
import type { ArcEvent } from './arcs';
import { EVENT_TYPES, resolveTypeId } from './event-types';
import {
  buildExplorer,
  localLabels,
  EVENTS_PER_FILE,
  explorerArcs,
  explorerStarters,
  type Starter,
  toExplorerArcs,
  type ExplorerEventInput,
  type ExplorerOutput,
  type OfficeLine,
} from './explorer';
import type { Graph, GraphInput } from './graph';
import { getEntityPages, partitionYear } from './entity-pages-node';
import { loadGraph } from './graph-node';

/** Directory under public/api/v1/. */
export const EXPLORER_DIR = 'graph/explorer';

const PARTITION = /^\d{4}-\d{2}-\d{2}\.json$/;

function readJson(file: string): unknown {
  if (!existsSync(file)) return undefined;
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return undefined;
  }
}

type RawEvent = {
  id?: unknown;
  year?: unknown;
  title?: unknown;
  type?: unknown;
  status?: unknown;
  happening?: unknown;
  sources?: Array<{ tier?: unknown; url?: unknown }>;
};

function bestTier(sources: RawEvent['sources']): number | null {
  let best: number | null = null;
  for (const s of Array.isArray(sources) ? sources : []) {
    const t = typeof s?.tier === 'number' ? s.tier : Number(s?.tier);
    if (Number.isInteger(t) && t >= 1 && t <= 4 && (best === null || t < best)) best = t;
  }
  return best;
}

/** The articles an event cites; a home page or a section front is not one. */
function articles(sources: RawEvent['sources']): string[] {
  const keys = (Array.isArray(sources) ? sources : []).map((s) => (typeof s?.url === 'string' ? urlKey(s.url) : null));
  return [...new Set(keys.filter((k): k is string => !!k && k.length - k.indexOf('/') > 20 && k.includes('/')))];
}

/** A title in Spanish, when it is translated. */
const inSpanish = (title: string): string | undefined => {
  const t = eventTitle(title, 'es');
  return t.lang ? undefined : t.text;
};

/**
 * One tracker's events, keyed by id; the first occurrence of an id wins.
 * `membership` (`tracker/event` → happening id, the graph's
 * `happeningOfEvent`) says which shared fact an event belongs to: since the
 * graph is fed at write time, event files carry no `happening` field
 * (the ontology happenings files are the only record); a field still present in an old
 * file is used only when the membership has no entry.
 */
export function readExplorerEvents(trackerDir: string, slug: string, membership: ReadonlyMap<string, string> = new Map()): Map<string, ExplorerEventInput> {
  const out = new Map<string, ExplorerEventInput>();
  const add = (ev: RawEvent, year: string) => {
    if (typeof ev?.id !== 'string' || out.has(ev.id)) return;
    const title = typeof ev.title === 'string' ? ev.title.trim() : '';
    if (!title) return;
    const date = resolveEventDate(year);
    const titleEs = inSpanish(title);
    const urls = articles(ev.sources);
    out.set(ev.id, {
      tracker: slug,
      id: ev.id,
      date,
      title,
      ...(titleEs ? { titleEs } : {}),
      ...(date && hasSpanishPage({ tracker: slug, id: ev.id, day: date }) ? { esPage: true } : {}),
      ...(urls.length ? { urls } : {}),
      tier: bestTier(ev.sources),
      typeId: resolveTypeId(ev.type),
      ...(ev.status === 'unverified' ? { unverified: true } : {}),
      ...((): { happening?: string } => {
        const hp = membership.get(`${slug}/${ev.id}`) ?? (typeof ev.happening === 'string' ? ev.happening : undefined);
        return hp ? { happening: hp } : {};
      })(),
    });
  };
  const timeline = readJson(join(trackerDir, 'data', 'timeline.json'));
  if (Array.isArray(timeline)) {
    for (const era of timeline) {
      const events = (era as { events?: unknown })?.events;
      if (Array.isArray(events)) for (const ev of events as RawEvent[]) add(ev, String(ev?.year ?? ''));
    }
  }
  const dir = join(trackerDir, 'data', 'events');
  const files = existsSync(dir) ? readdirSync(dir).filter((f) => PARTITION.test(f)).sort() : [];
  for (const file of files) {
    const events = readJson(join(dir, file));
    if (Array.isArray(events)) for (const ev of events as RawEvent[]) add(ev, partitionYear(String(ev?.year ?? ''), file));
  }
  return out;
}

/** The offices a person holds on `asOf`, in both languages. */
export function officeLines(root: string, asOf: string): (id: string) => OfficeLine[] {
  return (id) => {
    const es = officesHeld(id, asOf, 'es', root);
    return officesHeld(id, asOf, 'en', root).map((o, i) => ({ en: o.text, es: es[i].text, ...(o.source ? { source: o.source } : {}) }));
  };
}

/** Build the explorer from a repository root and a graph already loaded from it. */
export async function buildExplorerFromDisk(root: string, input: GraphInput, graph: Graph, now: Date = new Date()): Promise<ExplorerOutput> {
  const asOf = now.toISOString().slice(0, 10);
  const events = new Map<string, ExplorerEventInput>();
  for (const slug of [...graph.trackers.keys()].sort()) {
    for (const [id, ev] of readExplorerEvents(join(root, 'trackers', slug), slug, graph.happeningOfEvent)) events.set(`${slug}/${id}`, ev);
  }
  const arcEvents: ArcEvent[] = [...events.values()].map((e) => ({
    tracker: e.tracker,
    id: e.id,
    date: e.date,
    title: e.title,
    ...(e.happening ? { happening: e.happening } : {}),
  }));
  const arcs = toExplorerArcs(explorerArcs(arcEvents, graph.relations, asOf), events);
  const entityPages = new Set(getEntityPages(root, now).keys());
  const namesEs = Object.fromEntries(input.trackers.map((t) => [t.slug, topicName(t.slug, t.shortName || t.name, 'es')]));
  return buildExplorer({
    input,
    graph,
    events,
    entityPages,
    arcs,
    typeGroups: EVENT_TYPES.groups.map((g) => ({ id: g.id, label: g.label })),
    trackerNamesEs: namesEs,
    offices: officeLines(root, asOf),
    toSpanish: inSpanish,
    asOf,
  });
}

/**
 * Write the explorer under `outDir` (public/api/v1): compact JSON, the AI
 * disclaimer first like every API file. Returns the files written and their
 * total size in bytes.
 */
export async function writeExplorerFiles(
  root: string,
  outDir: string,
  input: GraphInput,
  graph: Graph,
  disclaimer: unknown,
  now: Date = new Date(),
): Promise<{ files: number; bytes: number; output: ExplorerOutput }> {
  const output = await buildExplorerFromDisk(root, input, graph, now);
  const generated = now.toISOString();
  let files = 0;
  let bytes = 0;
  const write = (rel: string, data: Record<string, unknown>) => {
    const full = join(outDir, EXPLORER_DIR, rel);
    mkdirSync(dirname(full), { recursive: true });
    const text = JSON.stringify({ disclaimer, generated, ...data });
    writeFileSync(full, text);
    files++;
    bytes += Buffer.byteLength(text);
  };
  write('index.json', { ...output.index });
  write('search.json', { ...output.search });
  write('network.json', { ...output.network });
  for (const { month, file } of output.activity) write(`activity/${month}.json`, { ...file });
  write('arcs.json', { count: output.arcs.length, arcs: output.arcs });
  for (const n of output.nodes) write(`nodes/${n.kind}/${encodeURIComponent(n.id)}.json`, { ...n.file });
  for (const r of output.rows) write(`rows/${r.kind}/${encodeURIComponent(r.id)}.json`, { ...r.file });
  for (let i = 0; i * EVENTS_PER_FILE < output.events.length; i++) write(`events/${i}.json`, { events: output.events.slice(i * EVENTS_PER_FILE, (i + 1) * EVENTS_PER_FILE) });
  return { files, bytes, output };
}

/** Topic → the name it is about, for the links that ask for the topic. */
export function getSubjects(root: string = process.cwd()): Record<string, string> {
  const { input, graph } = loadGraph(root);
  return Object.fromEntries(input.trackers.flatMap((t) => (t.subject && graph.trackers.has(t.slug) && graph.entities.has(t.subject) ? [[t.slug, t.subject]] : [])));
}

let startersMemo: Starter[] | undefined;

/** Starting points for the /graph/ page shell, built once per process. */
export function getExplorerStarters(root: string = process.cwd()): Starter[] {
  if (!startersMemo) {
    const { input, graph } = loadGraph(root);
    startersMemo = explorerStarters(graph, input, new Set(getEntityPages(root).keys())).map((s) => {
      const es = s.k === 't' ? topicName(s.id, s.l, 'es') : s.l;
      return es === s.l ? s : { ...s, L: { es } };
    });
  }
  return startersMemo;
}

/** Pairs whose way is worth a look, on the first view: far apart, and both in the news. */
const PAIRS: Array<[string, string]> = [['Q6126837', 'Q253414'], ['Q5771800', 'Q3874799'], ['Q13580495', 'Q5771800']];

export function getExplorerPairs(root: string = process.cwd()): Array<[Starter, Starter]> {
  const { graph } = loadGraph(root);
  const named = (id: string): Starter | undefined => {
    const e = graph.entities.get(id);
    const L = e && localLabels(e.labels);
    return e && { k: 'e', id, l: e.labels.en, ...(L ? { L } : {}), s: e.kind };
  };
  return PAIRS.map(([a, b]) => [named(a), named(b)]).filter((p): p is [Starter, Starter] => !!p[0] && !!p[1]);
}
