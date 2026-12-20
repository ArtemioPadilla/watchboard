// ON-07 wiring: the nightly and the hourly act prompts receive the ontology
// context as a step output (never a `$(…)` in the prompt), the links an agent
// proposes are decided before the lint and the JSON gates, the duplicate
// metric reaches the metrics run file, and the audit files are committed.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const read = (f: string) => readFileSync(join(ROOT, '.github/workflows', f), 'utf8');
const nightly = read('update-data.yml');
const hourly = read('hourly-scan.yml');

/** Steps of a workflow by name, in file order. */
function steps(src: string): { name: string; text: string }[] {
  return src
    .split(/\n {6}- (?=name: )/)
    .slice(1)
    .map((t) => ({ name: t.match(/^name: (.*)\n/)![1].trim(), text: t }));
}
const stepOf = (src: string, name: string) => {
  const found = steps(src).filter((s) => s.name === name);
  expect(found, name).toHaveLength(1);
  return found[0].text;
};
const indexOf = (src: string, name: string) => steps(src).findIndex((s) => s.name === name);

describe('nightly (update-data.yml)', () => {
  it('builds the context per tracker and hands it over as a step output', () => {
    const s = stepOf(nightly, 'Build ontology context for prompt');
    expect(s).toMatch(/\n\s+id: onto\n/);
    expect(s).toContain('SLUG: ${{ matrix.slug }}');
    expect(s).toContain('npx tsx scripts/ontology/ingest-context.ts --slug "$SLUG" --out /tmp/ingest-context.txt');
    expect(s).toContain('bash scripts/ci/set-output-file.sh ontology /tmp/ingest-context.txt');
    const prompt = stepOf(nightly, 'Update data with Claude Code');
    expect(prompt).toContain('${{ steps.onto.outputs.ontology }}');
    expect(prompt).toMatch(/set\s+"happening" to the id listed for that fact/);
  });

  it('decides the links before Zod and the lint, and reports the metric', () => {
    expect(stepOf(nightly, 'Accept happening links')).toContain('npx tsx scripts/ontology/ingest-accept.ts --pipeline nightly');
    expect(indexOf(nightly, 'Accept happening links')).toBeLessThan(indexOf(nightly, 'Validate Zod schemas'));
    expect(indexOf(nightly, 'Accept happening links')).toBeLessThan(indexOf(nightly, 'Lint new events'));
    expect(stepOf(nightly, 'Lint new events')).toContain('--ingest-out /tmp/ingest-duplicates.json');
    expect(stepOf(nightly, 'Summarise nightly research')).toContain('--ingest /tmp/ingest-duplicates.json');
    expect(stepOf(nightly, 'Collect metrics')).toContain("{ ingest: JSON.parse(require('fs').readFileSync('/tmp/ingest-duplicates.json', 'utf8')) }");
    expect(stepOf(nightly, 'Commit and push data')).toContain('if [ -d ontology/ingest-audit ]; then git add ontology/ingest-audit; fi');
  });
});

describe('hourly act (hourly-scan.yml)', () => {
  it('adds the context to the act prompt through the ctx step', () => {
    const ctx = stepOf(hourly, 'Prepare schema and config context');
    expect(ctx).toContain('npx tsx scripts/ontology/ingest-context.ts --slug "$TRACKER" --out /tmp/ingest-context.txt');
    expect(ctx).toContain('bash scripts/ci/set-output-file.sh ontology /tmp/ingest-context.txt');
    const act = stepOf(hourly, 'Update tracker data');
    expect(act).toContain('${{ steps.ctx.outputs.ontology }}');
    expect(act).toContain('4. OTHER TRACKERS');
  });

  it('decides the links before the lint and the JSON validation, and commits the audit', () => {
    expect(stepOf(hourly, 'Accept happening links')).toContain('npx tsx scripts/ontology/ingest-accept.ts --pipeline hourly-scan --tracker "$TRACKER"');
    expect(indexOf(hourly, 'Accept happening links')).toBeLessThan(indexOf(hourly, 'Lint new events'));
    expect(indexOf(hourly, 'Accept happening links')).toBeLessThan(indexOf(hourly, 'Validate modified JSON'));
    expect(stepOf(hourly, 'Lint new events')).toContain('--ingest-out /tmp/ingest-duplicates.json');
    expect(stepOf(hourly, 'Collect metrics')).toContain("ingest: JSON.parse(fs.readFileSync('/tmp/ingest-duplicates.json', 'utf8'))");
    expect(stepOf(hourly, 'Commit and push')).toContain('if [ -d ontology/ingest-audit ]; then git add ontology/ingest-audit; fi');
  });
});

// Graph feeding at write time (2026-12-20): entities, event types and
// happenings for the events a run wrote, before its data commit, writing only
// ontology/ (scripts/ontology/ingest-graph.ts). Never able to cost the commit.
describe('feed the graph before the data commit', () => {
  it('nightly: after the links are decided, before "Commit and push data", staged with the data', () => {
    const s = stepOf(nightly, 'Feed the graph');
    expect(s).toContain('npx tsx scripts/ontology/ingest-graph.ts');
    expect(s).toContain('continue-on-error: true');
    expect(s).toContain('git add -A ontology/event-entities ontology/happenings');
    expect(indexOf(nightly, 'Accept happening links')).toBeLessThan(indexOf(nightly, 'Feed the graph'));
    expect(indexOf(nightly, 'Feed the graph')).toBeLessThan(indexOf(nightly, 'Commit and push data'));
  });

  it('hourly act: for its own tracker, before "Commit and push", which stages it', () => {
    const s = stepOf(hourly, 'Feed the graph');
    expect(s).toContain('npx tsx scripts/ontology/ingest-graph.ts --tracker "$TRACKER"');
    expect(s).toContain('continue-on-error: true');
    expect(indexOf(hourly, 'Accept happening links')).toBeLessThan(indexOf(hourly, 'Feed the graph'));
    expect(indexOf(hourly, 'Feed the graph')).toBeLessThan(indexOf(hourly, 'Commit and push'));
    expect(stepOf(hourly, 'Commit and push')).toContain('git add -A ontology/event-entities ontology/happenings');
  });
});
