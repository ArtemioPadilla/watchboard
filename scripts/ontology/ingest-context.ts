#!/usr/bin/env tsx
/**
 * ingest-context.ts — the ontology slice an ingestion agent gets in its
 * prompt (ontology plan ON-07, §6.2 step 3 and §6.3 step 4).
 *
 *   npx tsx scripts/ontology/ingest-context.ts --slug <tracker> [--out file] [--now ISO]
 *
 * First, when there is any, the events of this tracker whose twin in another
 * one gives another number of dead or injured (lib/twin-tolls.ts). Then three
 * lists, newest first, each line whole:
 *  1. FOCUS ENTITIES — the tracker's most frequent entities
 *     (ontology/event-entities/{slug}.json, ON-05) with the name to write and
 *     a few aliases from the catalog (ontology/entities/, ON-04);
 *  2. RECENT HAPPENINGS — happenings of the last RECENT_HAPPENING_DAYS days
 *     with a member in this tracker (ontology/happenings/, ON-06), with the
 *     other trackers' events in them;
 *  3. NEIGHBOUR EVENTS — the last NEIGHBOUR_DAYS days of events of the
 *     tracker's neighbours (typed `related`, `ai.relatedTrackers`, and the
 *     trackers it already shares happenings with), each with the id to link
 *     it by: its happening, or the id ON-06 would give a happening that
 *     starts with it (`happeningId(date, tracker/id)`). That id is what
 *     scripts/ontology/ingest-accept.ts accepts as a proposal.
 *
 * The output is capped at MAX_BYTES so it costs little in every prompt:
 * whole lines are dropped from the end of list 3, then 2, then 1. Draft
 * trackers never appear (not built, nothing may point at them). Offline,
 * deterministic for a fixed --now, no model call.
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { DISCOVERED_ENTITY_FILE, DiscoveredEntityFileSchema, ENTITY_FILE, EntityFileSchema, type Entity, type Happening } from '../../src/lib/ontology/schemas';
import { articleKey } from '../lib/related-trackers';
import { happeningId } from './lib/happenings';
import { loadHappenings } from './sample-happenings';
import { twinTolls } from './lib/twin-tolls';
import { membershipOf } from './lib/happening-store';

export const MAX_BYTES = 6000;
export const FOCUS_ENTITIES = 12;
/** An entity in fewer of the tracker's events than this is not a focus. */
export const MIN_FOCUS_EVENTS = 3;
export const RECENT_HAPPENING_DAYS = 30;
/** Plan §6.3 step 4: the happenings of the last 72 h of the neighbours. */
export const NEIGHBOUR_DAYS = 3;
export const MAX_NEIGHBOURS = 12;
/** Counts still move for days after an incident; older pairs are for a person. */
export const TWIN_TOLL_DAYS = 14;
export const MAX_TWIN_TOLLS = 4;
export const MAX_NEIGHBOUR_EVENTS = 15;
export const MAX_PER_NEIGHBOUR = 5;
/** Short all-caps aliases worth showing; other ISO-like codes ("SA", "SAU") are noise. */
const KEEP_ACRONYMS = new Set(['US', 'USA', 'UK', 'UAE', 'DRC', 'EU', 'UN', 'AU', 'IDF', 'RSF', 'SAF', 'NATO', 'IAEA', 'ICC', 'ICJ', 'WHO', 'IRGC', 'PKK', 'M23', 'ISIS', 'ISW']);

export interface TrackerInfo {
  slug: string;
  status: string;
  /** Typed `related` (ON-02, from shared articles), in file order. */
  related: string[];
  /** `ai.relatedTrackers` (untyped, often filled mechanically at init). */
  aiRelated: string[];
}

export interface NeighbourEvent {
  tracker: string;
  id: string;
  date: string;
  title: string;
  happening?: string;
  /** First source URL that names an article (articleKey), if any. */
  source?: string;
}

export interface ContextInput {
  slug: string;
  now: Date;
  trackers: Map<string, TrackerInfo>;
  /** Entity id → number of this tracker's events that mention it. */
  entityCounts: Map<string, number>;
  entities: Map<string, Entity>;
  happenings: Happening[];
  /** Events of other trackers dated within NEIGHBOUR_DAYS (any tracker; filtered here). */
  recentEvents: NeighbourEvent[];
  /** How this tracker's events write each entity's aliases: entity id → alias → count. */
  aliasUse?: Map<string, Map<string, number>>;
}

const isoDay = (d: Date): string => d.toISOString().slice(0, 10);
const daysBefore = (now: Date, n: number): string => isoDay(new Date(now.getTime() - n * 864e5));

/** Alias forms worth showing: the ones this tracker's events use (most used first), else none. */
export function aliasCandidates(e: Entity): string[] {
  const label = e.labels.en;
  const out: string[] = [];
  for (const a of [...(e.aliases.en ?? []), ...(e.demonyms?.en ?? [])]) {
    const s = a.trim();
    if (!s || s === label || out.includes(s) || s.length > 40) continue;
    if (/^[A-Z0-9]{1,4}$/.test(s) && !KEEP_ACRONYMS.has(s)) continue;
    out.push(s);
  }
  return out;
}

function aliasesOf(e: Entity, use: Map<string, number> | undefined): string[] {
  if (!use) return [];
  return aliasCandidates(e)
    .filter((a) => (use.get(a) ?? 0) > 0)
    .sort((a, b) => use.get(b)! - use.get(a)! || a.localeCompare(b))
    .slice(0, 3);
}

/**
 * Neighbours, most telling first: typed `related` (written from shared
 * articles by ON-02), then the trackers it already shares happenings with,
 * then `ai.relatedTrackers`.
 */
export function neighboursOf(input: Pick<ContextInput, 'slug' | 'trackers' | 'happenings'>): string[] {
  const me = input.trackers.get(input.slug);
  const shared = new Map<string, number>();
  for (const h of input.happenings) {
    if (!h.members.some((m) => m.tracker === input.slug)) continue;
    for (const m of h.members) if (m.tracker !== input.slug) shared.set(m.tracker, (shared.get(m.tracker) ?? 0) + 1);
  }
  const bySharing = [...shared].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([s]) => s);
  const out: string[] = [];
  for (const s of [...(me?.related ?? []), ...bySharing, ...(me?.aiRelated ?? [])]) {
    const t = input.trackers.get(s);
    if (!t || t.status === 'draft' || s === input.slug || out.includes(s)) continue;
    out.push(s);
    if (out.length === MAX_NEIGHBOURS) break;
  }
  return out;
}

export function buildIngestContext(input: ContextInput): string {
  const today = isoDay(input.now);
  const focus = [...input.entityCounts]
    .filter(([id, n]) => n >= MIN_FOCUS_EVENTS && input.entities.has(id))
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, FOCUS_ENTITIES)
    .map(([id]) => {
      const e = input.entities.get(id)!;
      const al = aliasesOf(e, input.aliasUse?.get(id));
      return `- ${e.labels.en} (${e.id}, ${e.kind.replace('_', ' ')})${al.length ? ` — also written ${al.map((a) => `"${a}"`).join(', ')}` : ''}`;
    });

  const since = daysBefore(input.now, RECENT_HAPPENING_DAYS);
  const own = input.happenings
    .filter((h) => h.date >= since && h.date <= today && h.members.some((m) => m.tracker === input.slug))
    .sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id))
    .map((h) => {
      const mine = h.members.filter((m) => m.tracker === input.slug).map((m) => m.event);
      const others = h.members.filter((m) => m.tracker !== input.slug).map((m) => `${m.tracker} (${m.event})`);
      return `- ${h.id} · ${h.date} · "${h.title}" — yours: ${mine.join(', ')}; also in ${others.join(', ')}`;
    });

  const rank = new Map(neighboursOf(input).map((s, i) => [s, i]));
  const from = daysBefore(input.now, NEIGHBOUR_DAYS);
  const ownHappenings = new Set(input.happenings.filter((h) => h.members.some((m) => m.tracker === input.slug)).map((h) => h.id));
  // Closest neighbours first, at most MAX_PER_NEIGHBOUR each so one busy
  // tracker does not fill the list; then newest first within a neighbour.
  const perNeighbour = new Map<string, number>();
  const near = input.recentEvents
    .filter((e) => rank.has(e.tracker) && e.date >= from && e.date <= today && !(e.happening && ownHappenings.has(e.happening)))
    .sort((a, b) => rank.get(a.tracker)! - rank.get(b.tracker)! || b.date.localeCompare(a.date) || a.id.localeCompare(b.id))
    .filter((e) => {
      const n = (perNeighbour.get(e.tracker) ?? 0) + 1;
      perNeighbour.set(e.tracker, n);
      return n <= MAX_PER_NEIGHBOUR;
    })
    .slice(0, MAX_NEIGHBOUR_EVENTS)
    .map((e) => {
      const link = e.happening ?? happeningId(e.date, `${e.tracker}/${e.id}`);
      return `- [${e.tracker}] ${e.date} · "${e.title}" — link id ${link}${e.source ? ` · source ${e.source}` : ''}`;
    });

  const twins = twinTolls(input.happenings, daysBefore(input.now, TWIN_TOLL_DAYS))
    .filter((t) => t.a.tracker === input.slug || t.b.tracker === input.slug)
    .slice(0, MAX_TWIN_TOLLS)
    .map((t) => {
      const [mine, other] = t.a.tracker === input.slug ? [t.a, t.b] : [t.b, t.a];
      return `- ${t.date} · your ${mine.event} says ${mine.counts.join('/')} ${t.measure}: "${mine.title}" — [${other.tracker}] says ${other.counts.join('/')}: "${other.title}"`;
    });

  const head = [
    `ONTOLOGY CONTEXT for ${input.slug} (${today}; from ontology/ and the neighbour trackers' event files)`,
    'How to use it:',
    '- Write the focus entities by the first name given, not by another spelling.',
    '- Before adding an event, look for the same fact (same actors, place and action, within 2 days) in the two lists below.',
    '  If it is there, do not write a second full account. Add what is new to your own existing event, or write a short event',
    '  with only what is specific to this tracker and set "happening": "<the id listed for that fact>" on it. Another outlet as',
    '  source is fine: it is still the same fact. Use only ids listed here; never make one up. A check after you finish keeps a',
    '  link when both events cite one article, or tell the same thing in title and detail, within 2 days, and removes it otherwise.',
  ];
  const sections: { title: string; lines: string[]; empty: string }[] = [
    ...(twins.length ? [{ title: 'SAME INCIDENT, ANOTHER COUNT (check these first: open the newest source of each side; if they are one incident and yours is the older count, correct your title, detail and sources; if they are two scopes, a street and the whole region, make your title say which):', lines: twins, empty: '' }] : []),
    { title: `FOCUS ENTITIES (most frequent in this tracker's events):`, lines: focus, empty: '- (none yet)' },
    { title: `RECENT HAPPENINGS with an event of this tracker (last ${RECENT_HAPPENING_DAYS} days):`, lines: own, empty: '- (none)' },
    { title: `NEIGHBOUR EVENTS (related trackers, last ${NEIGHBOUR_DAYS} days):`, lines: near, empty: '- (none)' },
  ];
  const render = () =>
    [...head, ...sections.flatMap((s) => ['', s.title, ...(s.lines.length ? s.lines : [s.empty])])].join('\n') + '\n';
  let text = render();
  // Drop whole lines, lowest priority first, until it fits.
  for (let i = sections.length - 1; i >= 0 && Buffer.byteLength(text) > MAX_BYTES; i--) {
    while (sections[i].lines.length && Buffer.byteLength(text) > MAX_BYTES) {
      sections[i].lines.pop();
      text = render();
    }
  }
  return text;
}

// ── I/O ──

function readJson<T>(file: string): T | null {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) as T; } catch { return null; }
}

export function loadTrackers(root: string): Map<string, TrackerInfo> {
  const out = new Map<string, TrackerInfo>();
  const dir = path.join(root, 'trackers');
  if (!fs.existsSync(dir)) return out;
  for (const slug of fs.readdirSync(dir).sort()) {
    const cfg = readJson<{ status?: string; related?: { slug?: string }[]; ai?: { relatedTrackers?: string[] } }>(path.join(dir, slug, 'tracker.json'));
    if (!cfg) continue;
    const related = (cfg.related ?? []).map((r) => r?.slug).filter((s): s is string => typeof s === 'string');
    const aiRelated = (cfg.ai?.relatedTrackers ?? []).filter((s): s is string => typeof s === 'string');
    out.set(slug, { slug, status: String(cfg.status ?? 'active'), related, aiRelated });
  }
  return out;
}

export function loadEntities(root: string): Map<string, Entity> {
  const out = new Map<string, Entity>();
  for (const f of Object.values(ENTITY_FILE)) {
    const json = readJson<unknown>(path.join(root, 'ontology', 'entities', f));
    if (!json) continue;
    for (const e of EntityFileSchema.parse(json).entities) out.set(e.id, e);
  }
  const discovered = readJson<unknown>(path.join(root, 'ontology', 'entities', DISCOVERED_ENTITY_FILE));
  if (discovered) for (const e of DiscoveredEntityFileSchema.parse(discovered).entities) if (!out.has(e.id)) out.set(e.id, e);
  return out;
}

export function entityCounts(root: string, slug: string): Map<string, number> {
  const file = readJson<{ events?: Record<string, { entities?: string[] }> }>(path.join(root, 'ontology', 'event-entities', `${slug}.json`));
  const out = new Map<string, number>();
  for (const ev of Object.values(file?.events ?? {})) for (const id of ev.entities ?? []) out.set(id, (out.get(id) ?? 0) + 1);
  return out;
}

/**
 * Partition events of the given trackers dated within NEIGHBOUR_DAYS of
 * `now`, each with the happening ontology/happenings/ puts it in
 * (`membership`; event files carry no happening ids).
 */
export function loadRecentEvents(root: string, slugs: string[], now: Date, membership: Map<string, string> = new Map()): NeighbourEvent[] {
  const days = Array.from({ length: NEIGHBOUR_DAYS + 1 }, (_, i) => daysBefore(now, i));
  const out: NeighbourEvent[] = [];
  for (const slug of slugs) {
    for (const day of days) {
      const list = readJson<unknown[]>(path.join(root, 'trackers', slug, 'data', 'events', `${day}.json`));
      if (!Array.isArray(list)) continue;
      for (const raw of list as Record<string, unknown>[]) {
        if (!raw || typeof raw.id !== 'string' || typeof raw.title !== 'string') continue;
        const sources = Array.isArray(raw.sources) ? (raw.sources as { url?: unknown }[]) : [];
        const src = sources.map((s) => s?.url).find((u): u is string => typeof u === 'string' && u.length <= 180 && !!articleKey(u));
        const hp = membership.get(`${slug}/${raw.id}`);
        out.push({
          tracker: slug,
          id: raw.id,
          date: day,
          title: raw.title,
          ...(hp ? { happening: hp } : {}),
          ...(src ? { source: src } : {}),
        });
      }
    }
  }
  return out;
}

/** Word-boundary count of each focus candidate's aliases in this tracker's event titles and details. */
export function aliasUse(root: string, slug: string, entities: Entity[]): Map<string, Map<string, number>> {
  const texts: string[] = [];
  const dir = path.join(root, 'trackers', slug, 'data', 'events');
  for (const f of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
    const list = readJson<{ title?: unknown; detail?: unknown }[]>(path.join(dir, f));
    if (Array.isArray(list)) for (const e of list) texts.push(`${typeof e?.title === 'string' ? e.title : ''}\n${typeof e?.detail === 'string' ? e.detail : ''}`);
  }
  const all = texts.join('\n');
  const out = new Map<string, Map<string, number>>();
  for (const e of entities) {
    const m = new Map<string, number>();
    for (const a of aliasCandidates(e)) {
      const re = new RegExp(`(?<![\\p{L}\\p{N}])${a.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'gu');
      const n = all.match(re)?.length ?? 0;
      if (n) m.set(a, n);
    }
    out.set(e.id, m);
  }
  return out;
}

export function contextFor(root: string, slug: string, now: Date): string {
  const trackers = loadTrackers(root);
  const hpDir = path.join(root, 'ontology', 'happenings');
  const happenings = fs.existsSync(hpDir) ? loadHappenings(hpDir) : [];
  const neighbours = neighboursOf({ slug, trackers, happenings });
  const counts = entityCounts(root, slug);
  const entities = loadEntities(root);
  const top = [...counts].sort((a, b) => b[1] - a[1]).slice(0, FOCUS_ENTITIES * 2).map(([id]) => entities.get(id)).filter((e): e is Entity => !!e);
  return buildIngestContext({
    slug,
    now,
    trackers,
    entityCounts: counts,
    entities,
    happenings,
    recentEvents: loadRecentEvents(root, neighbours, now, membershipOf(happenings)),
    aliasUse: aliasUse(root, slug, top),
  });
}

function argValue(argv: string[], flag: string): string | undefined {
  const i = argv.indexOf(flag);
  return i >= 0 ? argv[i + 1] : undefined;
}

export function main(argv: string[], log: (s: string) => void = console.log, root = process.cwd()): number {
  const slug = argValue(argv, '--slug');
  if (!slug || !/^[a-z0-9][a-z0-9-]{0,59}$/.test(slug)) {
    log('usage: ingest-context.ts --slug <tracker> [--out file] [--now ISO]');
    return 2;
  }
  const now = argValue(argv, '--now') ? new Date(argValue(argv, '--now')!) : new Date();
  const text = contextFor(root, slug, now);
  const out = argValue(argv, '--out');
  if (out) {
    fs.writeFileSync(out, text);
    log(`[ingest-context] ${slug}: ${Buffer.byteLength(text)} bytes → ${out}`);
  } else {
    log(text);
  }
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main(process.argv.slice(2));
