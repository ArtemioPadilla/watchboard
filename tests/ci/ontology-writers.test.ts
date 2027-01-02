// One writer per ontology file family (2026-12-20, plan phase 6), in the
// spirit of tests/ci/scan-pipeline.test.ts: the graph is fed at write time
// by several workflows now, so a new script or workflow that writes one of
// these families must be added here on purpose, next to the reason it may.
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const WRITES = /writeFileSync|rmSync|renameSync|unlinkSync|appendFileSync|writeJson\(|writeAll\(|writeMonthFiles\(/;

interface Family {
  family: string;
  /** How code names the family's path. */
  marker: RegExp;
  /** Modules that write it. */
  writers: string[];
  /** Modules that mention it and write something else, with what. */
  readers: Record<string, string>;
  /** Workflows that `git add` it by name. */
  workflows: string[];
}

const FAMILIES: Family[] = [
  {
    family: 'ontology/event-entities/',
    marker: /event-entities/,
    writers: [
      'scripts/ontology/extract-entities.ts', // full rebuild (weekly)
      'scripts/ontology/ingest-graph.ts', // write time: the touched events' lines
      'scripts/ontology/discover-entities.ts', // re-extracts after adding entities (through extract-entities writeAll)
      'scripts/ontology/sample-entities.ts', // the hand-labelled sample file only
      'scripts/ci/merge-json.mjs', // three-way merge on a rebase
    ],
    readers: { 'scripts/ontology/ingest-context.ts': 'writes only its --out prompt file' },
    workflows: ['update-data.yml', 'hourly-scan.yml', 'metrics-daily.yml'],
  },
  {
    family: 'ontology/happenings/',
    marker: /ontology\/happenings|'ontology', 'happenings'|HAPPENINGS_DIR/,
    writers: [
      'scripts/ontology/lib/happening-store.ts', // month files (writeMonthFiles), for build-happenings and ingest-graph
      'scripts/ontology/build-happenings.ts', // audit.json and the metric
      'scripts/ontology/sample-happenings.ts', // the hand-checked sample only
      'scripts/ci/merge-json.mjs',
    ],
    readers: {
      'scripts/ontology/ingest-graph.ts': 'writes month files through happening-store',
      'scripts/ontology/ingest-accept.ts': 'reads overrides; writes the ingest audit and strips proposals from event files',
      'scripts/ontology/ingest-context.ts': 'writes only its --out prompt file',
      'scripts/check-kpi-contradictions.ts': 'reads the groups for the counts two trackers give; writes only kpi-contradictions.json',
      'scripts/ontology/lib/corpus.ts': 'reads only',
      'scripts/ontology/lib/integrity.ts': 'reads only',
      'scripts/ontology/lib/strip-happening.ts': 'removes `happening` from event files (the reverse of this family); mentions it in comments',
    },
    workflows: ['update-data.yml', 'hourly-scan.yml'],
  },
  {
    family: 'ontology/ingest-audit/',
    marker: /ingest-audit|AUDIT_DIRNAME/,
    writers: ['scripts/ontology/ingest-accept.ts', 'scripts/ontology/compact-ingest-audit.ts'],
    readers: { 'scripts/ontology/build-happenings.ts': 'reads accepted links; writes happenings' },
    workflows: ['update-data.yml', 'hourly-scan.yml'],
  },
  {
    family: 'ontology/candidates/ and ontology/entities/discovered.json',
    marker: /ontology\/candidates|'candidates'\)|discovered\.json|DISCOVERED_ENTITY_FILE/,
    writers: ['scripts/ontology/discover-entities.ts'],
    readers: {
      'scripts/ontology/extract-entities.ts': 'reads discovered.json into the catalog',
      'scripts/ontology/ingest-context.ts': 'reads discovered.json; writes only its --out prompt file',
    },
    workflows: ['metrics-daily.yml'],
  },
  {
    family: 'ontology/threads.json',
    marker: /ontology\/threads\.json|THREADS_FILE|writeThreads/,
    writers: ['scripts/ontology/build-threads.ts'], // writeThreads, also for the edition's finish step
    readers: { 'scripts/edition/cli.ts': 'names and updates storylines through writeThreads; writes the edition' },
    workflows: ['edition.yml'],
  },
];

function files(dir: string, out: string[] = []): string[] {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (f === 'node_modules') continue;
    if (statSync(p).isDirectory()) files(p, out);
    else if (/\.(ts|mjs|sh)$/.test(f) && !/\.test\.ts$/.test(f)) out.push(relative(ROOT, p));
  }
  return out;
}
const code = [...files(join(ROOT, 'scripts')), ...files(join(ROOT, 'src'))].map((f) => ({ f, text: readFileSync(join(ROOT, f), 'utf8') }));
const workflows = readdirSync(join(ROOT, '.github/workflows')).filter((f) => f.endsWith('.yml')).map((f) => ({ f, text: readFileSync(join(ROOT, '.github/workflows', f), 'utf8') }));

describe.each(FAMILIES)('$family', (fam) => {
  it('is written only by its listed modules', () => {
    const writing = code.filter(({ text }) => fam.marker.test(text) && WRITES.test(text)).map(({ f }) => f);
    const allowed = new Set([...fam.writers, ...Object.keys(fam.readers)]);
    expect(writing.filter((f) => !allowed.has(f)), 'a new module writes near this family: list it as a writer or a reader, with why').toEqual([]);
    for (const w of fam.writers) expect(code.find((c) => c.f === w), `${w} is gone`).toBeDefined();
  });

  it('is committed by name only by its listed workflows', () => {
    const name = fam.family.split(' ')[0].replace(/\/$/, '');
    const adding = workflows.filter(({ text }) => text.split('\n').some((l) => /git add/.test(l) && l.includes(name))).map(({ f }) => f).sort();
    expect(adding).toEqual([...fam.workflows].sort());
  });
});
