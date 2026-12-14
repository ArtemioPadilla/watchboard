/**
 * sample-entities.ts — the labelled sample that measures the ON-05
 * extractor's precision (plan §8: >= 90 % on 200 events).
 *
 *   npx tsx scripts/ontology/sample-entities.ts --draw [--git <ref>]   (re)draw the sample, keeping existing labels
 *   npx tsx scripts/ontology/sample-entities.ts                        print precision from the labels
 *
 * The sample is deterministic: the SAMPLE_SIZE events with the smallest
 * sha1 of `tracker/id`. Each extracted entity becomes one row with the
 * surface form and its context; a person labels `correct` true or false
 * (does the event really refer to that entity?) and may list entities the
 * extractor missed. tests/ontology-event-entities.test.ts checks that the
 * rows still match ontology/event-entities/ and that precision holds.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { gitRefFromArgv, loadCorpus } from './lib/corpus';
import { buildMatcher, extractEntities, fold, lowercaseDominant } from './lib/entity-extract';
import { loadCatalog } from './extract-entities';

export const SAMPLE_SIZE = 200;
export const SAMPLE_PATH = path.join(process.cwd(), 'ontology', 'event-entities', 'sample-labelled.json');

export interface SampleRow {
  id: string;
  label: string;
  surface: string;
  context: string;
  correct: boolean | null;
  /** Why a row is wrong, when it is. */
  note?: string;
}

export interface SampleEvent {
  tracker: string;
  event: string;
  title: string;
  rows: SampleRow[];
  /** Entities a person saw in the text and the extractor did not return (labels, free text). */
  missed?: string[];
}

export interface Sample {
  version: 1;
  method: string;
  events: SampleEvent[];
}

export function precisionOf(sample: Sample): { rows: number; labelled: number; correct: number; precision: number; withEntity: number } {
  const rows = sample.events.flatMap((e) => e.rows);
  const labelled = rows.filter((r) => r.correct !== null);
  const correct = labelled.filter((r) => r.correct).length;
  return {
    rows: rows.length,
    labelled: labelled.length,
    correct,
    precision: labelled.length ? correct / labelled.length : 0,
    withEntity: sample.events.filter((e) => e.rows.length).length,
  };
}

const hash = (s: string) => crypto.createHash('sha1').update(s).digest('hex');

function draw(gitRef?: string): void {
  const catalog = loadCatalog();
  const corpus = loadCorpus({ gitRef });
  const m = buildMatcher({ entities: catalog.entities, terms: catalog.terms, commonWords: lowercaseDominant(corpus.events.map((e) => e.detail)), dropSurfaces: catalog.dropSurfaces });
  const label = new Map(catalog.entities.map((e) => [e.id, e.labels.en]));
  const previous: Sample | null = fs.existsSync(SAMPLE_PATH) ? JSON.parse(fs.readFileSync(SAMPLE_PATH, 'utf8')) : null;
  const old = new Map<string, SampleRow>();
  const oldMissed = new Map<string, string[]>();
  for (const e of previous?.events ?? []) {
    for (const r of e.rows) old.set(`${e.tracker}/${e.event}|${r.id}`, r);
    if (e.missed) oldMissed.set(`${e.tracker}/${e.event}`, e.missed);
  }
  const seen = new Set<string>();
  const chosen = corpus.events
    .filter((e) => { const k = `${e.tracker}/${e.id}`; if (seen.has(k)) return false; seen.add(k); return true; })
    .map((e) => ({ e, h: hash(`${e.tracker}/${e.id}`) }))
    .sort((a, b) => a.h.localeCompare(b.h))
    .slice(0, SAMPLE_SIZE)
    .map(({ e }) => e);
  const events: SampleEvent[] = chosen.map((ev) => {
    const x = extractEntities(m, ev, corpus.trackers.get(ev.tracker)?.country);
    const rows = x.entities.map((id): SampleRow => {
      const first = x.mentions.find((mm) => mm.entity === id)!;
      const text = fold(first.field === 'title' ? ev.title : ev.detail);
      const at = text.indexOf(first.surface);
      const context = at < 0 ? first.surface : text.slice(Math.max(0, at - 60), at + first.surface.length + 60).replace(/\s+/g, ' ');
      const prev = old.get(`${ev.tracker}/${ev.id}|${id}`);
      return { id, label: label.get(id) ?? id, surface: first.surface, context: `${first.field}: …${context}…`, correct: prev?.correct ?? null, ...(prev?.note ? { note: prev.note } : {}) };
    });
    const missed = oldMissed.get(`${ev.tracker}/${ev.id}`);
    return { tracker: ev.tracker, event: ev.id, title: ev.title, rows, ...(missed ? { missed } : {}) };
  });
  const sample: Sample = {
    version: 1,
    method: `The ${SAMPLE_SIZE} events with the smallest sha1("tracker/id"); one row per extracted entity, labelled by hand: correct = the event text refers to that entity (a demonym counts for its state).`,
    events,
  };
  fs.writeFileSync(SAMPLE_PATH, JSON.stringify(sample, null, 2) + '\n');
  const p = precisionOf(sample);
  console.log(`Sample: ${events.length} events, ${p.rows} rows, ${p.rows - p.labelled} unlabelled`);
}

function main(): void {
  const argv = process.argv.slice(2);
  if (argv.includes('--draw')) return draw(gitRefFromArgv(argv));
  const sample = JSON.parse(fs.readFileSync(SAMPLE_PATH, 'utf8')) as Sample;
  const p = precisionOf(sample);
  console.log(`Rows ${p.rows}, labelled ${p.labelled}, correct ${p.correct}: precision ${(p.precision * 100).toFixed(1)} %; events with >= 1 entity ${p.withEntity}/${sample.events.length}`);
  for (const e of sample.events) for (const r of e.rows) if (r.correct === false) console.log(`  ✗ ${e.tracker}/${e.event}: ${r.label} ← "${r.surface}"`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
