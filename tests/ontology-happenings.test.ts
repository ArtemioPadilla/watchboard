/**
 * ON-06 output: ontology/happenings/ validates, every member event in
 * trackers/ carries its happening id and no other event carries one, the
 * metric agrees with the files and the hand-checked sample has no false
 * grouping.
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { HAPPENING_ID_RE, type Happening } from '../src/lib/ontology/schemas';
import { TimelineEventSchema } from '../src/lib/schemas';
import { loadHappenings, SAMPLE_PATH, SAMPLE_SIZE, type CheckedHappening } from '../scripts/ontology/sample-happenings';
import { acceptedLinks } from '../scripts/ontology/ingest-audit';

const ROOT = process.cwd();
const happenings: Happening[] = loadHappenings(path.join(ROOT, 'ontology', 'happenings'));
const metric = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', '_metrics', 'happenings.json'), 'utf8'));
const sample = JSON.parse(fs.readFileSync(SAMPLE_PATH, 'utf8')).happenings as CheckedHappening[];

function trackerEvents(): Map<string, string | undefined> {
  const out = new Map<string, string | undefined>();
  const base = path.join(ROOT, 'trackers');
  for (const slug of fs.readdirSync(base)) {
    const dir = path.join(base, slug, 'data');
    const files: { file: string; timeline: boolean }[] = [];
    if (fs.existsSync(path.join(dir, 'events'))) for (const f of fs.readdirSync(path.join(dir, 'events'))) files.push({ file: path.join(dir, 'events', f), timeline: false });
    if (fs.existsSync(path.join(dir, 'timeline.json'))) files.push({ file: path.join(dir, 'timeline.json'), timeline: true });
    for (const { file, timeline } of files) {
      if (!file.endsWith('.json')) continue;
      let json: any;
      try { json = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { continue; }
      const evs = timeline ? (Array.isArray(json) ? json.flatMap((e: any) => e?.events ?? []) : []) : Array.isArray(json) ? json : [];
      for (const e of evs) if (e && typeof e.id === 'string') out.set(`${slug}/${e.id}`, e.happening);
    }
  }
  return out;
}

describe('ontology/happenings', () => {
  it('has unique ids and multi-tracker members', () => {
    expect(happenings.length).toBeGreaterThan(100);
    expect(new Set(happenings.map((h) => h.id)).size).toBe(happenings.length);
    for (const h of happenings) expect(new Set(h.members.map((m) => m.tracker)).size).toBeGreaterThan(1);
  });
  // Bots rewrite event files every day; one that drops the field must not turn
  // every unrelated PR red, so a missing id is tolerated (re-running
  // build-happenings.ts restores it) but a wrong or stray one is not.
  it('writes the id on the member events and nowhere else', () => {
    const events = trackerEvents();
    const want = new Map<string, string>(happenings.flatMap((h) => h.members.map((m): [string, string] => [`${m.tracker}/${m.event}`, h.id])));
    const carried = [...want].filter(([k, id]) => events.get(k) === id).length;
    expect(carried / want.size).toBeGreaterThanOrEqual(0.9);
    // A link an ingestion agent proposed and ingest-accept.ts accepted
    // (ON-07) joins the happening files at the next weekly refresh; until
    // then its audit record is what makes it right.
    const accepted = acceptedLinks(ROOT);
    const wrong = [...events].filter(([k, v]) => v !== undefined && want.get(k) !== v && accepted.get(k)?.happening !== v);
    expect(wrong).toEqual([]);
  });
  it('agrees with the metric', () => {
    expect(metric.happenings).toBe(happenings.length);
    expect(metric.groupedEvents).toBe(happenings.reduce((n, h) => n + h.members.length, 0));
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
      expect(s.members).toEqual(ids.get(s.id)!.members.map((m) => `${m.date} [${m.tracker}] ${m.title}`));
      expect(s.sameFact, s.id).toBe(true);
    }
  });
});
