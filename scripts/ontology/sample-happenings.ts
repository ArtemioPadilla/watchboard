/**
 * sample-happenings.ts — the hand-checked sample behind ON-06's "0 false
 * groupings in 100" (plan §8).
 *
 *   npx tsx scripts/ontology/sample-happenings.ts --draw   (re)draw from ontology/happenings/, keeping verdicts
 *   npx tsx scripts/ontology/sample-happenings.ts          print the verdicts
 *
 * The SAMPLE_SIZE happenings with the smallest sha1 of their id. A person
 * reads the member titles (and the events when in doubt) and sets
 * `sameFact`: do all members tell one fact? tests/ontology-happenings.test.ts
 * fails if a sampled happening is missing, unchecked or judged false.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { HappeningFileSchema, type Happening } from '../../src/lib/ontology/schemas';

export const SAMPLE_SIZE = 100;
const DIR = path.join(process.cwd(), 'ontology', 'happenings');
export const SAMPLE_PATH = path.join(DIR, 'sample-checked.json');

export interface CheckedHappening {
  id: string;
  members: string[];
  sameFact: boolean | null;
  note?: string;
}

export function loadHappenings(dir = DIR): Happening[] {
  return fs
    .readdirSync(dir)
    .filter((f) => /^\d{4}-\d{2}\.json$/.test(f))
    .flatMap((f) => HappeningFileSchema.parse(JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'))).happenings);
}

export const sampleOf = (all: Happening[], n = SAMPLE_SIZE): Happening[] =>
  [...all]
    .map((h) => ({ h, k: crypto.createHash('sha1').update(h.id).digest('hex') }))
    .sort((a, b) => a.k.localeCompare(b.k))
    .slice(0, n)
    .map(({ h }) => h);

function main(): void {
  const prevFile = fs.existsSync(SAMPLE_PATH) ? JSON.parse(fs.readFileSync(SAMPLE_PATH, 'utf8')) : null;
  const prev: CheckedHappening[] = prevFile?.happenings ?? [];
  if (process.argv.includes('--draw')) {
    const old = new Map(prev.map((p) => [`${p.id}|${p.members.join('|')}`, p]));
    const happenings = sampleOf(loadHappenings()).map((h): CheckedHappening => {
      const members = h.members.map((m) => `${m.date} [${m.tracker}] ${m.title}`);
      const p = old.get(`${h.id}|${members.join('|')}`);
      return { id: h.id, members, sameFact: p?.sameFact ?? null, ...(p?.note ? { note: p.note } : {}) };
    });
    fs.writeFileSync(SAMPLE_PATH, JSON.stringify({ version: 1, method: prevFile?.method ?? `The ${SAMPLE_SIZE} happenings with the smallest sha1(id), checked by hand: sameFact = every member tells one fact.`, happenings }, null, 2) + '\n');
    console.log(`Sample: ${happenings.length}, unchecked ${happenings.filter((h) => h.sameFact === null).length}`);
    return;
  }
  const bad = prev.filter((h) => h.sameFact === false);
  console.log(`Checked ${prev.filter((h) => h.sameFact !== null).length}/${prev.length}; false groupings ${bad.length}`);
  for (const b of bad) console.log(`  ✗ ${b.id}: ${b.note ?? ''}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
