/**
 * A workflow that another workflow or a script dispatches with GITHUB_TOKEN
 * runs as `github-actions[bot]`. claude-code-action refuses a bot actor unless
 * the step lists it in `allowed_bots`, and the steps carry continue-on-error,
 * so the job went green having done nothing: the Serbia tracker's first update
 * after approval (update-data.yml, 2026-12-15) and the three story-queue
 * drafts (init-tracker.yml, 2026-12-16) never ran. #560 fixed the same thing
 * in hourly-scan.yml. This test finds every dispatch target and checks each of
 * its claude-code-action steps.
 */
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { expandAliases } from '../helpers/workflow-text';

const WF = '.github/workflows';

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    if (f === 'node_modules' || f.startsWith('.')) return [];
    return statSync(p).isDirectory() ? walk(p) : p.endsWith('.ts') ? [p] : [];
  });
}

function dispatchTargets(): Set<string> {
  const sources = [
    ...readdirSync(WF).filter((f) => f.endsWith('.yml')).map((f) => join(WF, f)),
    ...walk('scripts').filter((p) => !p.endsWith('.test.ts')),
  ];
  const out = new Set<string>();
  const patterns = [
    /gh workflow run\s+["']?([a-z0-9-]+\.yml)/g,
    /['"]workflow['"],\s*['"]run['"],\s*['"]([a-z0-9-]+\.yml)['"]/g,
    /workflows\/([a-z0-9-]+\.yml)\/dispatches/g,
  ];
  for (const file of sources) {
    const text = readFileSync(file, 'utf8');
    for (const re of patterns) for (const m of text.matchAll(re)) out.add(m[1]);
  }
  return out;
}

/** Each claude-code-action step's block of lines, up to the next step. */
function claudeSteps(text: string): string[] {
  const lines = text.split('\n');
  const steps: string[] = [];
  lines.forEach((line, i) => {
    if (!line.includes('uses: anthropics/claude-code-action')) return;
    const end = lines.findIndex((l, j) => j > i && /^\s*- (name|uses|run|id):/.test(l));
    steps.push(lines.slice(i, end === -1 ? undefined : end).join('\n'));
  });
  return steps;
}

describe('workflows dispatched by a bot allow the bot in claude-code-action', () => {
  const targets = [...dispatchTargets()].sort();

  it('finds the known dispatch targets, so the scan cannot pass vacuously', () => {
    expect(targets).toEqual(expect.arrayContaining(['update-data.yml', 'init-tracker.yml', 'seed-tracker.yml', 'deploy.yml']));
  });

  for (const wf of targets) {
    it(`${wf}: every claude-code-action step lists github-actions[bot] in allowed_bots`, () => {
      const text = expandAliases(readFileSync(join(WF, wf), 'utf8'));
      for (const step of claudeSteps(text)) {
        expect(step, `${wf}:\n${step.slice(0, 200)}`).toMatch(/allowed_bots:\s*["']?[^\n]*github-actions\[bot\]/);
      }
    });
  }
});
