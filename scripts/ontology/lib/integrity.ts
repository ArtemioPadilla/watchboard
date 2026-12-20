/**
 * integrity.ts — checks over the stored ontology that no schema can make:
 * every edge points at a node that exists, a QID appears once, and a name
 * does not answer to two entities unless a context rule decides between
 * them. Pure over loaded inputs; tests/ontology-integrity.test.ts runs it on
 * the real files in CI (2026-12-20, plan phase 6).
 */
import fs from 'node:fs';
import path from 'node:path';
import { DISCOVERED_ENTITY_FILE, ENTITY_FILE } from '../../../src/lib/ontology/schemas';
import { loadCorpus } from './corpus';
import { readHappenings } from './happening-store';
import { normalizeName } from '../../../src/lib/gazetteer';
import type { Entity, Happening } from '../../../src/lib/ontology/schemas';
import { surfaceIndex } from './candidates';

export interface IntegrityInput {
  /** `tracker/id` of every event of the built trackers. */
  events: Set<string>;
  trackers: Set<string>;
  /** Entity files by name, in their own order (duplicates across files matter). */
  entityFiles: Map<string, Entity[]>;
  eventEntities: Map<string, Record<string, { entities: string[]; place?: { id?: string } }>>;
  happenings: Happening[];
  relations: { from: { tracker: string; event: string }; to: { tracker: string; event: string } }[];
  dropSurfaces: { id: string; surface: string }[];
  contextRejects: { id: string }[];
}

export interface IntegrityReport {
  duplicateQids: string[];
  /** Normalised names two or more entities answer to with no rule to tell them apart. */
  ambiguousSurfaces: string[];
  eventEntityOrphans: string[];
  eventEntityUnknownTrackers: string[];
  unknownEntityRefs: string[];
  happeningMissingMembers: string[];
  eventsInTwoHappenings: string[];
  duplicateHappeningIds: string[];
  relationMissingEnds: string[];
}

export function checkIntegrity(i: IntegrityInput): IntegrityReport {
  const all = [...i.entityFiles.values()].flat();
  const count = new Map<string, number>();
  for (const e of all) count.set(e.id, (count.get(e.id) ?? 0) + 1);
  const ids = new Set(count.keys());

  // A dropSurface takes a name away from one entity; a context reject lets a
  // mention of that entity go when its context says otherwise.
  const dropped = new Set(i.dropSurfaces.map((d) => `${d.id}|${normalizeName(d.surface)}`));
  const ruled = new Set(i.contextRejects.map((r) => r.id));
  const ambiguous: string[] = [];
  for (const [k, set] of surfaceIndex(all)) {
    const left = [...set].filter((id) => !dropped.has(`${id}|${k}`));
    if (left.length > 1 && !left.some((id) => ruled.has(id))) ambiguous.push(k);
  }

  const r: IntegrityReport = {
    duplicateQids: [...count].filter(([, n]) => n > 1).map(([id]) => id).sort(),
    ambiguousSurfaces: ambiguous.sort(),
    eventEntityOrphans: [],
    eventEntityUnknownTrackers: [],
    unknownEntityRefs: [],
    happeningMissingMembers: [],
    eventsInTwoHappenings: [],
    duplicateHappeningIds: [],
    relationMissingEnds: [],
  };
  for (const [slug, events] of i.eventEntities) {
    if (!i.trackers.has(slug)) { r.eventEntityUnknownTrackers.push(slug); continue; }
    for (const [id, ev] of Object.entries(events)) {
      if (!i.events.has(`${slug}/${id}`)) r.eventEntityOrphans.push(`${slug}/${id}`);
      for (const e of ev.entities) if (!ids.has(e)) r.unknownEntityRefs.push(`${slug}/${id} → ${e}`);
      if (ev.place?.id && !ids.has(ev.place.id)) r.unknownEntityRefs.push(`${slug}/${id} → place ${ev.place.id}`);
    }
  }
  const seenHp = new Set<string>();
  const memberOf = new Map<string, string>();
  for (const h of i.happenings) {
    if (seenHp.has(h.id)) r.duplicateHappeningIds.push(h.id);
    seenHp.add(h.id);
    for (const m of h.members) {
      const k = `${m.tracker}/${m.event}`;
      if (!i.events.has(k)) r.happeningMissingMembers.push(`${h.id} → ${k}`);
      if (memberOf.has(k) && memberOf.get(k) !== h.id) r.eventsInTwoHappenings.push(`${k}: ${memberOf.get(k)}, ${h.id}`);
      memberOf.set(k, h.id);
    }
  }
  for (const rel of i.relations) {
    for (const end of [rel.from, rel.to]) if (!i.events.has(`${end.tracker}/${end.event}`)) r.relationMissingEnds.push(`${rel.from.tracker}/${rel.from.event} → ${rel.to.tracker}/${rel.to.event}`);
  }
  return r;
}

// ── loading the real files ──


const readJson = <T>(file: string, fallback: T): T => {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) as T; } catch { return fallback; }
};

export function loadIntegrityInput(root: string): IntegrityInput {
  const corpus = loadCorpus({ root });
  const onto = path.join(root, 'ontology');
  const entityFiles = new Map<string, Entity[]>();
  for (const f of [...Object.values(ENTITY_FILE), DISCOVERED_ENTITY_FILE]) {
    const p = path.join(onto, 'entities', f);
    if (fs.existsSync(p)) entityFiles.set(f, readJson<{ entities: Entity[] }>(p, { entities: [] }).entities);
  }
  const eventEntities = new Map<string, Record<string, { entities: string[]; place?: { id?: string } }>>();
  const eeDir = path.join(onto, 'event-entities');
  for (const f of fs.existsSync(eeDir) ? fs.readdirSync(eeDir).sort() : []) {
    if (!f.endsWith('.json') || f.startsWith('_') || f.startsWith('sample')) continue;
    const d = readJson<{ tracker: string; events: Record<string, { entities: string[]; place?: { id?: string } }> }>(path.join(eeDir, f), { tracker: f, events: {} });
    eventEntities.set(d.tracker, d.events);
  }
  const relDir = path.join(onto, 'relations');
  const relations = (fs.existsSync(relDir) ? fs.readdirSync(relDir).sort() : [])
    .filter((f) => /^\d{4}-\d{2}\.json$/.test(f))
    .flatMap((f) => readJson<{ relations: IntegrityInput['relations'] }>(path.join(relDir, f), { relations: [] }).relations);
  const overrides = readJson<{ dropSurfaces?: { id: string; surface: string }[]; contextRejects?: { id: string }[] }>(path.join(onto, 'entities', 'overrides.json'), {});
  return {
    events: new Set(corpus.events.map((e) => `${e.tracker}/${e.id}`)),
    trackers: new Set(corpus.trackers.keys()),
    entityFiles,
    eventEntities,
    happenings: readHappenings(path.join(onto, 'happenings')),
    relations,
    dropSurfaces: overrides.dropSurfaces ?? [],
    contextRejects: overrides.contextRejects ?? [],
  };
}
