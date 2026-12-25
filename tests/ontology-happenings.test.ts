/**
 * ON-06 output: ontology/happenings/ validates (membership lives there
 * only since 2026-12-20; tests/ontology-integrity.test.ts checks the members
 * exist and the event files carry no disagreeing id), the metric agrees with
 * the last full rebuild and the hand-checked sample has no false grouping.
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { HAPPENING_ID_RE, type Happening } from '../src/lib/ontology/schemas';
import { TimelineEventSchema } from '../src/lib/schemas';
import { loadHappenings, SAMPLE_PATH, SAMPLE_SIZE, type CheckedHappening } from '../scripts/ontology/sample-happenings';

const ROOT = process.cwd();
const happenings: Happening[] = loadHappenings(path.join(ROOT, 'ontology', 'happenings'));
const metric = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', '_metrics', 'happenings.json'), 'utf8'));
const sample = JSON.parse(fs.readFileSync(SAMPLE_PATH, 'utf8')).happenings as CheckedHappening[];

describe('ontology/happenings', () => {
  it('has unique ids and multi-tracker members', () => {
    expect(happenings.length).toBeGreaterThan(100);
    expect(new Set(happenings.map((h) => h.id)).size).toBe(happenings.length);
    for (const h of happenings) expect(new Set(h.members.map((m) => m.tracker)).size).toBeGreaterThan(1);
  });
  // The metric describes the last full rebuild (build-happenings.ts writes it
  // with audit.json); ingest-graph.ts adds happenings between rebuilds.
  it('agrees with the audit of the last full rebuild', () => {
    const audit = JSON.parse(fs.readFileSync(path.join(ROOT, 'ontology', 'happenings', 'audit.json'), 'utf8'));
    expect(metric).toEqual(audit.metric);
    expect(happenings.length).toBeGreaterThanOrEqual(Math.floor(metric.happenings * 0.9));
  });
});

describe('happening field', () => {
  const base = { id: 'x', year: 'May 2, 2026', title: 'T', type: 'diplomatic', detail: '', sources: [] };
  it('accepts hp_YYYYMMDD_hash6 and nothing else', () => {
    expect(TimelineEventSchema.safeParse({ ...base, happening: 'hp_20260502_0a1b2c' }).success).toBe(true);
    for (const bad of ['hp_2026052_0a1b2c', 'hp_20260502_0A1B2C', 'happening-1']) expect(TimelineEventSchema.safeParse({ ...base, happening: bad }).success).toBe(false);
    expect(HAPPENING_ID_RE.test('hp_20260502_0a1b2c')).toBe(true);
  });
});

describe('hand-checked sample', () => {
  it('checks 100 current happenings with no false grouping', () => {
    const ids = new Map(happenings.map((h) => [h.id, h]));
    expect(sample).toHaveLength(SAMPLE_SIZE);
    for (const s of sample) {
      expect(ids.has(s.id), s.id).toBe(true);
      // A headline may be rewritten later: the day and the topic say whether it is still the group that was read.
      expect(s.members.map((m) => m.slice(0, m.indexOf(']') + 1))).toEqual(ids.get(s.id)!.members.map((m) => `${m.date} [${m.tracker}]`));
      expect(s.sameFact, s.id).toBe(true);
    }
  });
});
