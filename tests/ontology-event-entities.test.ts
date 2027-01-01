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
import { precisionOf, SAMPLE_SIZE, type Sample } from '../scripts/ontology/sample-entities';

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
const discoveredIds = new Set(fs.existsSync(discoveredPath) ? DiscoveredEntityFileSchema.parse(JSON.parse(fs.readFileSync(discoveredPath, 'utf8'))).entities.map((e) => e.id) : []);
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

/** Title and detail of an event as they are today. */
function textOf(tracker: string, id: string): string {
  const dir = path.join(ROOT, 'trackers', tracker, 'data');
  const read = (f: string) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
  const own = [...(fs.existsSync(path.join(dir, 'events')) ? fs.readdirSync(path.join(dir, 'events')) : []).filter((f) => f.endsWith('.json')).flatMap((f) => read(`events/${f}`)), ...read('timeline.json').flatMap((era: { events: unknown[] }) => era.events)] as { id: string; title: string; detail?: string }[];
  const ev = own.find((x) => x.id === id);
  return ev ? `${ev.title} ${ev.detail ?? ''}` : '';
}

/** "title: …KIA Forces Kill 40…" → "KIA Forces Kill 40". */
const excerpt = (context: string): string => context.replace(/^(?:title|detail): /, '').replace(/^…|…$/g, '').trim();

describe('labelled sample', () => {
  it('has the full sample, every row labelled, precision >= 90 %', () => {
    expect(sample.events).toHaveLength(SAMPLE_SIZE);
    const p = precisionOf(sample);
    expect(p.labelled).toBe(p.rows);
    expect(p.precision).toBeGreaterThanOrEqual(0.9);
  });
  it('labels exactly what the committed files say for those events', () => {
    let same = 0;
    for (const e of sample.events) {
      const committed = files.get(e.tracker)?.events[e.event];
      expect(committed, `${e.tracker}/${e.event}`).toBeDefined();
      // What was labelled was this text. One corrected since (old ones are
      // rewritten from their sources or trimmed) names whom it names now.
      const text = textOf(e.tracker, e.event);
      if (!e.rows.every((r) => text.includes(excerpt(r.context)))) continue;
      same++;
      const now = committed!.entities.filter((id) => !discoveredIds.has(id));
      const labelled = e.rows.map((r) => r.id);
      // Entities the candidate queue added later are not part of the labelled
      // sample. One of them may also take the place of a broader labelled one,
      // since the longest name wins ("West Kordofan" for "Kordofan",
      // 2026-12-22): at most one labelled entity may go per addition, and
      // nothing outside the queue may appear.
      const gone = labelled.filter((id) => !now.includes(id));
      expect(labelled.filter((id) => now.includes(id)), `${e.tracker}/${e.event}`).toEqual(now);
      expect(gone.length, `${e.tracker}/${e.event} lost ${gone.join(', ')}`).toBeLessThanOrEqual(committed!.entities.length - now.length);
    }
    expect(same, 'events of the sample whose text is still the labelled one').toBeGreaterThan(SAMPLE_SIZE / 2);
  });
});
