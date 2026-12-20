/**
 * corpus.ts — read every built tracker's local events for the ontology
 * scripts (ON-04 actor candidates, ON-05 extraction, ON-06 happenings).
 *
 * Two backends with the same output:
 *  - the working tree (default): trackers/{slug}/tracker.json,
 *    data/events/*.json and the eras of data/timeline.json;
 *  - a git ref (`gitRef`): the same paths read with `git cat-file --batch`,
 *    so a sparse checkout without trackers/ can still measure main.
 *
 * Draft trackers are skipped (not built, nothing may point at them). Events
 * keep the file they came from so a later step can splice them in place.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { resolveEventDate } from '../../../src/lib/timeline-utils';
import { happeningsOfTexts, membershipOf, MONTH_FILE_RE } from './happening-store';

export interface CorpusSource {
  name?: string;
  url?: string;
  tier?: number;
  [k: string]: unknown;
}

export interface CorpusEvent {
  tracker: string;
  id: string;
  /** YYYY-MM-DD when known: the partition's date, else the `year` field resolved. */
  date: string | null;
  title: string;
  detail: string;
  type: string;
  sources: CorpusSource[];
  /** Path relative to the repo root, e.g. trackers/x/data/events/2026-05-02.json. */
  file: string;
  origin: 'partition' | 'timeline';
  /**
   * The happening (ON-06) the event belongs to, joined from
   * ontology/happenings/ (lib/happening-store.ts). Never read from the event
   * file: event files carry no derived ids since 2026-12-20, and a
   * `happening` an ingestion agent writes there is only a proposal for
   * ingest-accept.ts.
   */
  happening?: string;
}

export interface CorpusTracker {
  slug: string;
  status: string;
  country?: string;
  city?: string;
  state?: string;
  domain?: string;
  name?: string;
  config: Record<string, unknown>;
  /** data/map-points.json labels and coordinates (for the gazetteer). */
  mapPoints: { label: string; lat: number; lon: number }[];
}

export interface Corpus {
  trackers: Map<string, CorpusTracker>;
  events: CorpusEvent[];
  /** Raw text of every file read, keyed by repo-relative path (for splicing). */
  texts: Map<string, string>;
}

export interface LoadOptions {
  root?: string;
  gitRef?: string;
  /** Also keep the raw text of event files (needed to splice). */
  keepTexts?: boolean;
}

/** Where the happening month files live, relative to the repo root. */
export const HAPPENINGS_DIR = 'ontology/happenings';

type Reader = { list(): string[]; read(rel: string): string | null; readMany(rels: string[]): Map<string, string> };

function fsReader(root: string): Reader {
  return {
    list() {
      const out: string[] = [];
      const base = path.join(root, 'trackers');
      if (!fs.existsSync(base)) return out;
      for (const slug of fs.readdirSync(base).sort()) {
        const dir = path.join(base, slug);
        if (!fs.existsSync(path.join(dir, 'tracker.json'))) continue;
        out.push(`trackers/${slug}/tracker.json`);
        if (fs.existsSync(path.join(dir, 'data', 'timeline.json'))) out.push(`trackers/${slug}/data/timeline.json`);
        if (fs.existsSync(path.join(dir, 'data', 'map-points.json'))) out.push(`trackers/${slug}/data/map-points.json`);
        const ev = path.join(dir, 'data', 'events');
        if (fs.existsSync(ev)) for (const f of fs.readdirSync(ev).sort()) if (f.endsWith('.json')) out.push(`trackers/${slug}/data/events/${f}`);
      }
      const hp = path.join(root, HAPPENINGS_DIR);
      if (fs.existsSync(hp)) for (const f of fs.readdirSync(hp).sort()) if (MONTH_FILE_RE.test(f)) out.push(`${HAPPENINGS_DIR}/${f}`);
      return out;
    },
    read(rel) {
      try { return fs.readFileSync(path.join(root, rel), 'utf8'); } catch { return null; }
    },
    readMany(rels) {
      const m = new Map<string, string>();
      for (const r of rels) { const t = this.read(r); if (t != null) m.set(r, t); }
      return m;
    },
  };
}

function gitReader(root: string, ref: string): Reader {
  const ls = spawnSync('git', ['-C', root, 'ls-tree', '-r', '--name-only', ref, 'trackers/', `${HAPPENINGS_DIR}/`], { encoding: 'utf8', maxBuffer: 64 << 20 });
  if (ls.status !== 0) throw new Error(`git ls-tree ${ref} failed: ${ls.stderr}`);
  const all = ls.stdout.split('\n').filter(Boolean);
  const wanted = all
    .filter((p) => /^trackers\/[^/]+\/(tracker\.json|data\/timeline\.json|data\/map-points\.json|data\/events\/[^/]+\.json)$/.test(p) || /^ontology\/happenings\/\d{4}-\d{2}\.json$/.test(p))
    .sort();
  return {
    list: () => wanted,
    read(rel) { return this.readMany([rel]).get(rel) ?? null; },
    readMany(rels) {
      const m = new Map<string, string>();
      if (!rels.length) return m;
      const input = rels.map((r) => `${ref}:${r}`).join('\n') + '\n';
      const res = spawnSync('git', ['-C', root, 'cat-file', '--batch'], { input, maxBuffer: 1 << 30 });
      if (res.status !== 0) throw new Error(`git cat-file failed: ${res.stderr}`);
      const buf = res.stdout as Buffer;
      let pos = 0;
      for (const rel of rels) {
        const nl = buf.indexOf(10, pos);
        const header = buf.subarray(pos, nl).toString('utf8');
        pos = nl + 1;
        if (header.endsWith(' missing')) continue;
        const size = Number(header.split(' ')[2]);
        m.set(rel, buf.subarray(pos, pos + size).toString('utf8'));
        pos += size + 1; // trailing LF
      }
      return m;
    },
  };
}

function parse<T>(text: string | undefined | null): T | null {
  if (text == null) return null;
  try { return JSON.parse(text) as T; } catch { return null; }
}

function asEvent(raw: any, tracker: string, file: string, origin: CorpusEvent['origin'], partitionDate: string | null): CorpusEvent | null {
  if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string') return null;
  const year = raw.year == null ? '' : String(raw.year);
  return {
    tracker,
    id: raw.id,
    date: partitionDate ?? resolveEventDate(year),
    title: typeof raw.title === 'string' ? raw.title : '',
    detail: typeof raw.detail === 'string' ? raw.detail : '',
    type: typeof raw.type === 'string' ? raw.type : '',
    sources: Array.isArray(raw.sources) ? raw.sources.filter((s: unknown) => s && typeof s === 'object') : [],
    file,
    origin,
  };
}

export function loadCorpus(opts: LoadOptions = {}): Corpus {
  const root = opts.root ?? process.cwd();
  const reader = opts.gitRef ? gitReader(root, opts.gitRef) : fsReader(root);
  const files = reader.list();
  const texts = reader.readMany(files);
  const trackers = new Map<string, CorpusTracker>();
  for (const f of files) {
    const m = f.match(/^trackers\/([^/]+)\/tracker\.json$/);
    if (!m) continue;
    const cfg = parse<Record<string, any>>(texts.get(f));
    if (!cfg || cfg.status === 'draft') continue;
    trackers.set(m[1], {
      slug: m[1],
      status: String(cfg.status ?? 'active'),
      country: typeof cfg.country === 'string' ? cfg.country : undefined,
      city: typeof cfg.city === 'string' ? cfg.city : undefined,
      state: typeof cfg.state === 'string' ? cfg.state : undefined,
      domain: typeof cfg.domain === 'string' ? cfg.domain : undefined,
      name: typeof cfg.name === 'string' ? cfg.name : undefined,
      config: cfg,
      mapPoints: [],
    });
  }
  const events: CorpusEvent[] = [];
  for (const f of files) {
    const slug = f.split('/')[1];
    if (!trackers.has(slug)) continue;
    const part = f.match(/\/data\/events\/(\d{4}-\d{2}-\d{2})\.json$/);
    if (part || f.includes('/data/events/')) {
      const list = parse<unknown[]>(texts.get(f));
      if (!Array.isArray(list)) continue;
      for (const raw of list) { const e = asEvent(raw, slug, f, 'partition', part ? part[1] : null); if (e) events.push(e); }
    } else if (f.endsWith('/data/map-points.json')) {
      const pts = parse<unknown[]>(texts.get(f));
      if (Array.isArray(pts)) {
        trackers.get(slug)!.mapPoints = pts
          .filter((x: any) => x && typeof x.label === 'string')
          .map((x: any) => ({ label: x.label, lat: Number(x.lat), lon: Number(x.lon) }));
      }
    } else if (f.endsWith('/data/timeline.json')) {
      const eras = parse<Array<{ events?: unknown[] }>>(texts.get(f));
      if (!Array.isArray(eras)) continue;
      for (const era of eras) for (const raw of era?.events ?? []) { const e = asEvent(raw, slug, f, 'timeline', null); if (e) events.push(e); }
    }
  }
  // Membership lives in ontology/happenings/ only (lib/happening-store.ts).
  const membership = membershipOf(happeningsOfTexts([...texts].filter(([f]) => f.startsWith(`${HAPPENINGS_DIR}/`))));
  for (const e of events) {
    const hp = membership.get(`${e.tracker}/${e.id}`);
    if (hp) e.happening = hp;
  }
  if (!opts.keepTexts) for (const f of [...texts.keys()]) if (!f.endsWith('tracker.json')) texts.delete(f);
  return { trackers, events, texts };
}

/** Gazetteer inputs (src/lib/gazetteer.ts) from a loaded corpus. */
export function gazetteerInputsOf(corpus: Corpus): import('../../../src/lib/gazetteer').GazetteerTrackerInput[] {
  return [...corpus.trackers.values()].map((t) => {
    const map = t.config.map as { center?: { lat: number; lon: number } } | undefined;
    return { slug: t.slug, country: t.country, city: t.city, state: t.state, map: map?.center ? { center: map.center } : undefined, points: t.mapPoints };
  });
}

/** `--git <ref>` from argv, for scripts that accept either backend. */
export function gitRefFromArgv(argv: string[]): string | undefined {
  const i = argv.indexOf('--git');
  return i >= 0 ? argv[i + 1] : undefined;
}
