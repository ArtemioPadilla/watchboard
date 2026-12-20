/**
 * Graph integrity over the stored ontology (plan phase 6, 2026-12-20): no
 * edge to a missing node (event-entities lines, happening members, relation
 * ends, entity references), no QID twice, no event in two happenings, and no
 * new name that answers to two entities without a context rule — the 58
 * known ones are a baseline that may only shrink
 * (ontology/integrity-baseline.json). Membership of happenings lives in
 * ontology/happenings/ only; a `happening` an event file still carries must
 * agree with it or with an accepted ingest link.
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkIntegrity, loadIntegrityInput } from '../scripts/ontology/lib/integrity';
import { DiscoveredEntityFileSchema } from '../src/lib/ontology/schemas';
import { membershipOf, readHappenings } from '../scripts/ontology/lib/happening-store';
import { acceptedLinks } from '../scripts/ontology/ingest-audit';
import { filesWithField } from '../scripts/ontology/lib/strip-happening';

const ROOT = process.cwd();
const report = checkIntegrity(loadIntegrityInput(ROOT));
const baseline = JSON.parse(fs.readFileSync(path.join(ROOT, 'ontology', 'integrity-baseline.json'), 'utf8')) as { ambiguousSurfaces: string[] };

describe('ontology integrity', () => {
  it('has no edge to a missing node', () => {
    expect(report.eventEntityUnknownTrackers).toEqual([]);
    expect(report.eventEntityOrphans).toEqual([]);
    expect(report.unknownEntityRefs).toEqual([]);
    expect(report.happeningMissingMembers).toEqual([]);
    expect(report.relationMissingEnds).toEqual([]);
  });

  it('has each QID once, each happening id once, and each event in at most one happening', () => {
    expect(report.duplicateQids).toEqual([]);
    expect(report.duplicateHappeningIds).toEqual([]);
    expect(report.eventsInTwoHappenings).toEqual([]);
  });

  it('adds no ambiguous name, and the baseline only shrinks', () => {
    const known = new Set(baseline.ambiguousSurfaces);
    expect(report.ambiguousSurfaces.filter((s) => !known.has(s)), 'new ambiguous names: add a dropSurfaces/contextRejects rule').toEqual([]);
    const now = new Set(report.ambiguousSurfaces);
    expect(baseline.ambiguousSurfaces.filter((s) => !now.has(s)), 'no longer ambiguous: remove them from ontology/integrity-baseline.json').toEqual([]);
    expect(baseline.ambiguousSurfaces.length).toBeLessThanOrEqual(58);
  });

  it('keeps discovered entities valid and out of the curated catalog', () => {
    const p = path.join(ROOT, 'ontology', 'entities', 'discovered.json');
    if (!fs.existsSync(p)) return;
    DiscoveredEntityFileSchema.parse(JSON.parse(fs.readFileSync(p, 'utf8')));
  });

  it('leaves happening ids out of the event files, or agreeing with ontology/happenings', () => {
    // ingest-accept.ts takes an agent's proposal out of the file before the
    // data commit and the weekly rebuild removes any that slipped through;
    // until then a stray one must at least agree with the ontology.
    const membership = membershipOf(readHappenings(path.join(ROOT, 'ontology', 'happenings')));
    const accepted = acceptedLinks(ROOT);
    const wrong: string[] = [];
    for (const rel of filesWithField(ROOT)) {
      const slug = rel.split('/')[1];
      const json = JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
      const evs = rel.endsWith('timeline.json') ? json.flatMap((e: { events?: unknown[] }) => e?.events ?? []) : json;
      for (const e of evs) {
        if (typeof e?.happening !== 'string') continue;
        const k = `${slug}/${e.id}`;
        if (membership.get(k) !== e.happening && accepted.get(k)?.happening !== e.happening) wrong.push(`${k}: ${e.happening}`);
      }
    }
    expect(wrong).toEqual([]);
  });
});
