#!/usr/bin/env tsx
/**
 * ingest-graph.ts — feed the graph at write time: entities, event types and
 * happenings for the events a run added or changed, before its data commit
 * (nightly finalize, hourly act job). Deterministic, offline, no model, a
 * few seconds; writes only under ontology/.
 *
 *   npx tsx scripts/ontology/ingest-graph.ts                       events changed vs HEAD (working tree)
 *   npx tsx scripts/ontology/ingest-graph.ts --tracker <slug>      only that tracker's changes (hourly act)
 *   options: --base <ref> (default HEAD), --dry-run, --json <file> (counts for the step summary)
 *
 * Until 2026-12-20 the ontology followed the events a week late: the
 * extractor (ON-05) and the happening builder (ON-06) ran only in the Monday
 * refresh, so 0 of the 141 events written between 16 and 20 Dec had
 * entities. This applies the same functions to the touched events:
 *
 *  1. entities — extract-entities.ts `prepareExtraction` over the whole
 *     corpus (its common-word list and gazetteer are corpus-wide), applied
 *     to the touched events only; their lines in
 *     ontology/event-entities/{tracker}.json are set, a removed event's line
 *     goes, every other line stays;
 *  2. event types — the alias lookup of src/lib/ontology/event-types.ts
 *     (no model): counted and reported; the nightly's normalize-new-data.ts
 *     still gives a raw type nobody mapped its provisional alias;
 *  3. happenings — build-happenings.ts's full plan (accepted ingest links
 *     included), of which only the happenings holding a touched event are
 *     written into ontology/happenings/{YYYY-MM}.json
 *     (lib/happening-store.ts `mergeIncremental`).
 *
 * The Monday refresh (ontology-refresh.yml) is the full rebuild and runs the
 * same functions over everything; on a corpus where the touched events
 * change nothing else, both paths write the same bytes
 * (ingest-graph.test.ts compares them on a fixture), and the refresh
 * reports the drift it corrects.
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { EventEntities } from '../../src/lib/ontology/schemas';
import { EventEntitiesFileSchema } from '../../src/lib/ontology/schemas';
import { OTHER_TYPE_ID, typeIdFor } from '../../src/lib/ontology/event-types';
import { assertRef, changedEventFiles, eventsOfFile, EVENT_FILE, GitError, readAtRef } from '../lib/new-events';
import { loadCorpus, type Corpus } from './lib/corpus';
import { mergeIncremental, readHappenings, writeMonthFiles } from './lib/happening-store';
import { loadCatalog, prepareExtraction, readEventEntities, serialise, type Catalog } from './extract-entities';
import { fullPlan } from './build-happenings';

export interface Touched {
  /** `tracker/id` of events added or whose text, date, type or sources changed. */
  keys: Set<string>;
  /** `tracker/id` of events a changed file no longer holds. */
  removed: Set<string>;
  trackers: Set<string>;
}

const FINGERPRINT_FIELDS = ['title', 'detail', 'year', 'type', 'sources'] as const;
const fingerprint = (e: Record<string, unknown>): string => JSON.stringify(FINGERPRINT_FIELDS.map((f) => e[f] ?? null));

/** The events of the changed event files that are new or changed against `base`. */
export function touchedEvents(root: string, base: string, tracker?: string): Touched {
  const out: Touched = { keys: new Set(), removed: new Set(), trackers: new Set() };
  for (const file of changedEventFiles(root, base, { deleted: true })) {
    const m = file.match(EVENT_FILE)!;
    if (tracker && m[1] !== tracker) continue;
    // A day whose only event was joined or moved leaves no file: all of it is gone.
    let current: ReturnType<typeof eventsOfFile> = [];
    if (fs.existsSync(path.join(root, file))) {
      try { current = eventsOfFile(JSON.parse(fs.readFileSync(path.join(root, file), 'utf8')), file); } catch { continue; } // the JSON gate reports it
    }
    const before = new Map<string, string>();
    const baseText = readAtRef(root, base, file);
    if (baseText) {
      try { for (const r of eventsOfFile(JSON.parse(baseText), file)) before.set(String(r.event.id), fingerprint(r.event)); } catch { /* unparseable base: all new */ }
    }
    const now = new Set<string>();
    for (const r of current) {
      const id = String(r.event.id);
      now.add(id);
      if (before.get(id) === fingerprint(r.event)) continue;
      out.keys.add(`${m[1]}/${id}`);
      out.trackers.add(m[1]);
    }
    for (const id of before.keys()) {
      if (now.has(id)) continue;
      out.removed.add(`${m[1]}/${id}`);
      out.trackers.add(m[1]);
    }
  }
  // An id moved between files is not removed.
  for (const k of out.keys) out.removed.delete(k);
  return out;
}

export interface IngestResult {
  touched: number;
  entities: { events: number; withEntity: number; files: string[] };
  types: { events: number; typed: number; other: number; unmapped: string[] };
  happenings: { touchedGrouped: number; files: string[] };
}

/**
 * Apply the write-time pass for `touched` on the corpus at `root`. Pure
 * over the filesystem it is given; `catalog` and `corpus` may be injected
 * (tests).
 */
export function ingest(root: string, touched: Touched, opts: { dryRun?: boolean; catalog?: Catalog; corpus?: Corpus } = {}): IngestResult {
  const corpus = opts.corpus ?? loadCorpus({ root });
  const catalog = opts.catalog ?? loadCatalog(path.join(root, 'ontology', 'entities'));
  const res: IngestResult = {
    touched: touched.keys.size,
    entities: { events: 0, withEntity: 0, files: [] },
    types: { events: 0, typed: 0, other: 0, unmapped: [] },
    happenings: { touchedGrouped: 0, files: [] },
  };
  if (!touched.keys.size && !touched.removed.size) return res;

  // 1. Entities.
  const { extract } = prepareExtraction(corpus, catalog);
  const byKey = new Map<string, Corpus['events'][number]>();
  for (const e of corpus.events) if (!byKey.has(`${e.tracker}/${e.id}`)) byKey.set(`${e.tracker}/${e.id}`, e);
  const eeDir = path.join(root, 'ontology', 'event-entities');
  for (const slug of [...touched.trackers].sort()) {
    if (!corpus.trackers.has(slug)) continue; // a draft: not built, not in the graph
    const map = readEventEntities(eeDir, slug);
    for (const k of touched.keys) {
      if (!k.startsWith(`${slug}/`)) continue;
      const ev = byKey.get(k);
      if (!ev) continue;
      const r: EventEntities = extract(ev);
      map.set(ev.id, r);
      res.entities.events++;
      if (r.entities.length) res.entities.withEntity++;
    }
    for (const k of touched.removed) if (k.startsWith(`${slug}/`) && !byKey.has(k)) map.delete(k.slice(slug.length + 1));
    const file = path.join(eeDir, `${slug}.json`);
    if (!map.size) {
      // The full rebuild writes no file for a tracker without events.
      if (fs.existsSync(file)) {
        res.entities.files.push(path.relative(root, file));
        if (!opts.dryRun) fs.rmSync(file);
      }
      continue;
    }
    const text = serialise(slug, catalog.fetchedAt, map);
    EventEntitiesFileSchema.parse(JSON.parse(text));
    if (fs.existsSync(file) && fs.readFileSync(file, 'utf8') === text) continue;
    res.entities.files.push(path.relative(root, file));
    if (!opts.dryRun) {
      fs.mkdirSync(eeDir, { recursive: true });
      fs.writeFileSync(file, text);
    }
  }

  // 2. Event types: alias lookup only.
  for (const k of touched.keys) {
    const ev = byKey.get(k);
    if (!ev) continue;
    res.types.events++;
    const id = typeIdFor(ev.type);
    if (id === undefined) { if (ev.type.trim()) res.types.unmapped.push(ev.type); }
    else if (id === OTHER_TYPE_ID) res.types.other++;
    else res.types.typed++;
  }
  res.types.unmapped = [...new Set(res.types.unmapped)].sort();

  // 3. Happenings.
  const hpDir = path.join(root, 'ontology', 'happenings');
  const p = fullPlan(root, corpus);
  const allKeys = new Set(byKey.keys());
  const merged = mergeIncremental(readHappenings(hpDir), p.result.happenings, new Set([...touched.keys, ...touched.removed]), (k) => allKeys.has(k));
  for (const h of merged) for (const m of h.members) if (touched.keys.has(`${m.tracker}/${m.event}`)) res.happenings.touchedGrouped++;
  // `merged` holds every stored happening, so pruning removes only a month the merge emptied.
  res.happenings.files = writeMonthFiles(hpDir, merged, { prune: true, dryRun: opts.dryRun }).map((f) => path.relative(root, f));
  return res;
}

function argValue(argv: string[], flag: string): string | undefined {
  const i = argv.indexOf(flag);
  return i >= 0 ? argv[i + 1] : undefined;
}

export function main(argv: string[], log: (s: string) => void = console.log, root = process.cwd()): number {
  const base = argValue(argv, '--base') ?? 'HEAD';
  const dryRun = argv.includes('--dry-run');
  const t0 = Date.now();
  let touched: Touched;
  try {
    assertRef(root, base);
    touched = touchedEvents(root, base, argValue(argv, '--tracker'));
  } catch (e) {
    if (e instanceof GitError) { log(`[ingest-graph] ERROR: ${e.message}`); return 2; }
    throw e;
  }
  const r = ingest(root, touched, { dryRun });
  const secs = ((Date.now() - t0) / 1000).toFixed(1);
  log(
    `[ingest-graph] ${r.touched} events touched (${touched.removed.size} removed) in ${secs} s: ` +
      `entities for ${r.entities.events} (${r.entities.withEntity} with >= 1), ${r.entities.files.length} event-entities files; ` +
      `types ${r.types.typed} typed, ${r.types.other} other, ${r.types.unmapped.length} raw types without alias; ` +
      `${r.happenings.touchedGrouped} touched events in a happening, ${r.happenings.files.length} month files${dryRun ? ' (dry run, nothing written)' : ''}`,
  );
  if (r.types.unmapped.length) log(`[ingest-graph] raw types without alias: ${r.types.unmapped.join(', ')}`);
  const json = argValue(argv, '--json');
  if (json) fs.writeFileSync(json, JSON.stringify({ ...r, removed: touched.removed.size, seconds: Number(secs) }, null, 2) + '\n');
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main(process.argv.slice(2));
