/**
 * The committed ON-04 catalog (ontology/entities/*.json) must validate and
 * keep its size: >= 300 entities with a Wikidata QID, every country the
 * gazetteer knows, the anchors every tracker family relies on.
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ENTITY_FILE, EntityFileSchema, QID_RE, catalogProblems, type EntityFile } from '../src/lib/ontology/schemas';
import { COUNTRY_NAMES } from '../src/lib/country-names';

const DIR = path.join(process.cwd(), 'ontology', 'entities');
const files: EntityFile[] = Object.values(ENTITY_FILE)
  .filter((f) => fs.existsSync(path.join(DIR, f)))
  .map((f) => EntityFileSchema.parse(JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8'))));
const all = files.flatMap((f) => f.entities);

describe('ontology entity catalog', () => {
  it('validates as a whole', () => {
    expect(catalogProblems(files)).toEqual([]);
  });
  it('has at least 300 entities with a Wikidata QID', () => {
    expect(all.filter((e) => QID_RE.test(e.id)).length).toBeGreaterThanOrEqual(300);
  });
  it('has every UN-size set of states, including every code in country-names.ts', () => {
    const states = files.find((f) => f.kind === 'state')!.entities;
    expect(states.length).toBeGreaterThanOrEqual(193);
    const codes = new Set(states.map((s) => s.iso2));
    expect(Object.keys(COUNTRY_NAMES).filter((c) => !codes.has(c))).toEqual([]);
  });
  it('carries labels in the four site languages for most entities', () => {
    const full = all.filter((e) => e.labels.es && e.labels.fr && e.labels.pt).length;
    expect(full / all.length).toBeGreaterThan(0.8);
  });
  it('resolves the anchors to the right QIDs', () => {
    const byId = new Map(all.map((e) => [e.id, e]));
    expect(byId.get('Q794')?.iso2).toBe('IR');
    expect(byId.get('Q22686')?.kind).toBe('person');
    expect(byId.get('Q38799')?.kind).toBe('armed_group');
    expect(byId.get('Q7184')?.labels.en).toBe('NATO');
  });
  it('keeps the actors it chose explained by a corpus term', () => {
    for (const e of all.filter((x) => x.kind !== 'state')) expect(e.corpus?.term, e.id).toBeTruthy();
  });
});
