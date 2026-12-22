/**
 * ON-05 output (ontology/event-entities/): every tracker file validates and
 * points at catalog entities, coverage holds (>= 70 % of events with an
 * entity) and the hand-labelled sample still describes the committed data
 * with precision >= 90 %.
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { DISCOVERED_ENTITY_FILE, DiscoveredEntityFileSchema, ENTITY_FILE, EntityFileSchema, EventEntitiesFileSchema, type EventEntitiesFile } from '../src/lib/ontology/schemas';
import { fold } from '../scripts/ontology/lib/entity-extract';
import { precisionOf, SAMPLE_SIZE, type Sample, type SampleRow } from '../scripts/ontology/sample-entities';

const ROOT = process.cwd();
const DIR = path.join(ROOT, 'ontology', 'event-entities');
const curatedIds = new Set(
  Object.values(ENTITY_FILE)
    .map((f) => path.join(ROOT, 'ontology', 'entities', f))
    .filter((p) => fs.existsSync(p))
    .flatMap((p) => EntityFileSchema.parse(JSON.parse(fs.readFileSync(p, 'utf8'))).entities.map((e) => e.id)),
);
// The daily candidate queue's additions (scripts/ontology/discover-entities.ts).
const discoveredPath = path.join(ROOT, 'ontology', 'entities', DISCOVERED_ENTITY_FILE);
const discovered = fs.existsSync(discoveredPath) ? DiscoveredEntityFileSchema.parse(JSON.parse(fs.readFileSync(discoveredPath, 'utf8'))).entities : [];
const discoveredIds = new Set(discovered.map((e) => e.id));
const plain = (s: string): string => fold(s).toLowerCase();
const namesOf = new Map(discovered.map((e) => [e.id, [e.corpus.term, ...Object.values(e.labels), ...Object.values(e.aliases).flat()].map(plain)]));
/**
 * The longest name wins, so a name the candidate queue adds can take the words
 * of a labelled one: once "Senate Democrats" is an entity, that title no longer
 * gives "Democrats" (2026-12-22). True only when the event carries the longer
 * name's entity and the labelled mention stands inside that name.
 */
const takenByLongerName = (row: SampleRow, entities: string[]): boolean => {
  const surface = plain(row.surface);
  const context = plain(row.context);
  return entities.some((id) => (namesOf.get(id) ?? []).some((n) => n !== surface && n.includes(surface) && context.includes(n)));
};
const catalogIds = new Set([...curatedIds, ...discoveredIds]);
const files = new Map<string, EventEntitiesFile>(
  fs
    .readdirSync(DIR)
    .filter((f) => f.endsWith('.json') && !f.startsWith('_') && !f.startsWith('sample'))
    .map((f) => [f.replace(/\.json$/, ''), EventEntitiesFileSchema.parse(JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8')))]),
);
const summary = JSON.parse(fs.readFileSync(path.join(DIR, '_summary.json'), 'utf8'));
const sample = JSON.parse(fs.readFileSync(path.join(DIR, 'sample-labelled.json'), 'utf8')) as Sample;

describe('ontology/event-entities', () => {
  it('has one valid file per tracker, named after it, pointing only at catalog entities', () => {
    expect(files.size).toBeGreaterThan(100);
    for (const [slug, f] of files) {
      expect(f.tracker).toBe(slug);
      for (const ev of Object.values(f.events)) {
        for (const id of ev.entities) expect(catalogIds.has(id), `${slug}: ${id}`).toBe(true);
        if (ev.place?.id) expect(catalogIds.has(ev.place.id)).toBe(true);
      }
    }
  });
  // _summary.json describes the last full rebuild; ingest-graph.ts adds the
  // lines of new events between rebuilds (2026-12-20).
  it('covers at least 70 % of events with an entity, close to the last full rebuild', () => {
    const all = [...files.values()].flatMap((f) => Object.values(f.events));
    const withEntity = all.filter((e) => e.entities.length).length;
    expect(Math.abs(all.length - summary.events) / summary.events).toBeLessThan(0.1);
    expect(withEntity / all.length).toBeGreaterThanOrEqual(0.7);
  });
});

describe('labelled sample', () => {
  it('has the full sample, every row labelled, precision >= 90 %', () => {
    expect(sample.events).toHaveLength(SAMPLE_SIZE);
    const p = precisionOf(sample);
    expect(p.labelled).toBe(p.rows);
    expect(p.precision).toBeGreaterThanOrEqual(0.9);
  });
  it('labels exactly what the committed files say for those events', () => {
    for (const e of sample.events) {
      const committed = files.get(e.tracker)?.events[e.event];
      expect(committed, `${e.tracker}/${e.event}`).toBeDefined();
      // Entities the candidate queue added later are not part of the labelled
      // sample, and a labelled one may have given its words to one of them.
      const rows = e.rows.filter((r) => committed!.entities.includes(r.id) || !takenByLongerName(r, committed!.entities));
      expect(rows.map((r) => r.id), `${e.tracker}/${e.event}`).toEqual(committed!.entities.filter((id) => !discoveredIds.has(id)));
    }
  });
});
