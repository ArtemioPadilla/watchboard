/**
 * ontology/explorer-node.ts — read the corpus with node:fs and write the
 * graph explorer's files (explorer.ts) under public/api/v1/graph/explorer/.
 * Called once by scripts/generate-api.ts with the graph it already built.
 *
 * Events are dated exactly as entity-pages-node.ts dates them (timeline.json
 * eras first, then the daily partitions, a year-less `year` completed from
 * the file name), so every event link points at a page the build creates.
 *
 * Current roles (dated statements, plan phase 6): the offices
 * statements-node.ts `currentRolesById` finds in force for a person (head of
 * state or government, with the statement's first source). An entity with
 * none, or any error reading the statements, shows nothing.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { resolveEventDate } from '../timeline-utils';
import { currentRolesById } from './statements-node';
import { TRACKER_NAMES_ES } from '../tracker-names-es';
import type { ArcEvent } from './arcs';
import { EVENT_TYPES, resolveTypeId } from './event-types';
import {
  buildExplorer,
  explorerArcs,
  explorerStarters,
  type Starter,
  toExplorerArcs,
  type CurrentRole,
  type ExplorerEventInput,
  type ExplorerOutput,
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
  sources?: Array<{ tier?: unknown }>;
};

function bestTier(sources: RawEvent['sources']): number | null {
  let best: number | null = null;
  for (const s of Array.isArray(sources) ? sources : []) {
    const t = typeof s?.tier === 'number' ? s.tier : Number(s?.tier);
    if (Number.isInteger(t) && t >= 1 && t <= 4 && (best === null || t < best)) best = t;
  }
  return best;
}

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
    out.set(ev.id, {
      tracker: slug,
      id: ev.id,
      date: resolveEventDate(year),
      title,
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

/** The dated-statements provider (statements-node.ts); undefined when the statements cannot be read. Never throws. */
export async function loadRolesProvider(root: string, asOf: string = new Date().toISOString().slice(0, 10)): Promise<((id: string) => CurrentRole[]) | undefined> {
  try {
    const byId = currentRolesById(root, asOf);
    return (id) => sanitizeRoles(byId.get(id) ?? []);
  } catch {
    return undefined;
  }
}

/** Only well-formed roles; anything else from the provider is dropped. */
export function sanitizeRoles(raw: unknown): CurrentRole[] {
  if (!Array.isArray(raw)) return [];
  const out: CurrentRole[] = [];
  for (const r of raw) {
    if (!r || typeof r !== 'object' || typeof (r as CurrentRole).role !== 'string' || !(r as CurrentRole).role.trim()) continue;
    const { role, of, since, sourceUrl } = r as CurrentRole;
    out.push({
      role: role.trim(),
      ...(typeof of === 'string' && of.trim() ? { of: of.trim() } : {}),
      ...(typeof since === 'string' && /^\d{4}(-\d{2}(-\d{2})?)?$/.test(since) ? { since } : {}),
      ...(typeof sourceUrl === 'string' && /^https:\/\//.test(sourceUrl) ? { sourceUrl } : {}),
    });
  }
  return out.slice(0, 4);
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
  const arcs = toExplorerArcs(explorerArcs(arcEvents, graph.relations, asOf), (t, id) => !!events.get(`${t}/${id}`)?.date);
  const entityPages = new Set(getEntityPages(root, now).keys());
  const roles = await loadRolesProvider(root, asOf);
  return buildExplorer({
    input,
    graph,
    events,
    entityPages,
    arcs,
    typeGroups: EVENT_TYPES.groups.map((g) => ({ id: g.id, label: g.label })),
    trackerNamesEs: TRACKER_NAMES_ES,
    ...(roles ? { roles } : {}),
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
  write('arcs.json', { count: output.arcs.length, arcs: output.arcs });
  for (const n of output.nodes) write(`nodes/${n.kind}/${encodeURIComponent(n.id)}.json`, { ...n.file });
  return { files, bytes, output };
}

let startersMemo: Starter[] | undefined;

/** Starting points for the /graph/ page shell, built once per process. */
export function getExplorerStarters(root: string = process.cwd()): Starter[] {
  if (!startersMemo) {
    const { input, graph } = loadGraph(root);
    startersMemo = explorerStarters(graph, input, new Set(getEntityPages(root).keys()));
  }
  return startersMemo;
}
