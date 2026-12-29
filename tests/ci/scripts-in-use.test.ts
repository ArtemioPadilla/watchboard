// Every script is run by something (plan T4, 2026-12-22). Twenty-one were
// not, and what a person had to remember had been forgotten: 56 sources sat
// at a tier the table does not allow. A script is in use when a workflow, a composite action,
// package.json, the Makefile, the Dockerfile or the site's code runs or
// imports it, directly or through another script in use. One that only a
// person runs is listed in BY_HAND with when.
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));

const EVAL = 'repeats the decision-model evaluation (docs/proposals/decision-models.md)';
const BY_HAND: Record<string, string> = {
  'scripts/ci/pin-actions.ts': 'pins an action a person adds to a workflow; Dependabot keeps the pins',
  'scripts/eval/decider/kw-dump.ts': EVAL,
  'scripts/eval/decider/metrics.py': EVAL,
  'scripts/eval/decider/run_eval.py': EVAL,
  'scripts/geo/build-country-shapes.ts': 'rebuilds src/data/country-shapes.json when the outlines of the share cards change',
  'scripts/geo/build-known-places.ts': 'rebuilds src/data/known-places.json from GeoNames when many new topics came in',
  'scripts/lib/social-history.ts': 'social-proposal-history.ts',
  'scripts/lib/youtube-oauth.ts': 'youtube-oauth.ts',
  'scripts/local-hourly.ts': 'the heavy scan from a developer machine, through Bedrock, when the plan has no quota',
  'scripts/metrics/dispatch-replay.ts': 'measures a change to the heavy scan’s dispatch budget before it is made',
  'scripts/ontology/lib/integrity.ts': 'tests/ontology-integrity.test.ts',
  'scripts/ontology/sample-entities.ts': 'draws the sample a person labels when the extractor changes',
  'scripts/render-icons.ts': 'after a change to the site mark',
  'scripts/social-proposal-history.ts': 'before letting X post by rules (docs/runbooks/secrets-and-variables.md)',
  'scripts/youtube-oauth.ts': 'once, to authorise the YouTube channel (docs/runbooks/secrets-and-variables.md)',
};

function walk(dir: string, keep: RegExp, out: string[] = []): string[] {
  for (const f of readdirSync(dir)) {
    if (f === 'node_modules' || f === '__pycache__') continue;
    const p = join(dir, f);
    if (statSync(p).isDirectory()) walk(p, keep, out);
    else if (keep.test(f) && !/\.test\.\w+$/.test(f)) out.push(p);
  }
  return out;
}

/** Without comments: a script named in one is explained, not run. */
function code(path: string): string {
  const text = readFileSync(path, 'utf8');
  if (/\.(ts|tsx|mts|mjs|cjs|js|astro)$/.test(path)) return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  return text.replace(/^\s*#.*$/gm, '');
}

const all = walk(join(ROOT, 'scripts'), /\.(ts|mts|mjs|cjs|js|sh|py)$/);
const rel = (p: string) => relative(ROOT, p);

/** The scripts a file runs (by path) or imports. */
function uses(path: string): string[] {
  const text = code(path);
  const sibling = (s: string) => path.endsWith('.sh') && dirname(s) === dirname(path) && s !== path && text.includes(`/${basename(s)}`);
  const out = all.filter((s) => text.includes(rel(s)) || sibling(s) || (path.includes('/scripts/') && text.includes(`'${relative(join(ROOT, 'scripts'), s)}'`)));
  for (const m of text.matchAll(/(?:from|import|import\()\s*['"](\.{1,2}\/[^'"]+)['"]/g)) {
    const base = resolve(dirname(path), m[1]);
    for (const c of [base, `${base}.ts`, `${base}.mjs`, base.replace(/\.js$/, '.ts')]) if (all.includes(c)) out.push(c);
  }
  return out;
}

const inUse = new Set<string>();
const queue = [
  ...walk(join(ROOT, '.github'), /\.ya?ml$/),
  ...walk(join(ROOT, 'src'), /\.(ts|tsx|astro)$/),
  ...walk(join(ROOT, 'video'), /\.(ts|tsx|sh|json)$/).filter((p) => !p.includes('/output/') && !p.includes('/state/')),
  ...walk(join(ROOT, 'mcp'), /\.ts$/),
  ...['package.json', 'Makefile', 'Dockerfile', 'astro.config.mjs', 'tests/docker-smoke.sh'].map((f) => join(ROOT, f)).filter(existsSync),
];
while (queue.length) for (const s of uses(queue.pop()!)) if (!inUse.has(s)) { inUse.add(s); queue.push(s); }

describe('scripts/', () => {
  it('has nothing that neither a workflow nor a person runs', () => {
    const idle = all.map((p) => [rel(p), p] as const).filter(([r, p]) => !inUse.has(p) && !(r in BY_HAND)).map(([r]) => r);
    expect(idle).toEqual([]);
  });

  it('lists as run by hand only scripts that exist and nothing else runs', () => {
    const wrong = Object.keys(BY_HAND).filter((r) => !existsSync(join(ROOT, r)) || inUse.has(join(ROOT, r)));
    expect(wrong).toEqual([]);
  });
});
