/**
 * `npm run check-types` reads the `.astro` files too (T4). The page in the
 * fixture has the two mistakes that reached production in December 2026 — a
 * property the data does not have and a name nobody defined — plus a wrong
 * prop and a browser script that may be handling nothing.
 */
import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { parseTscOutput } from '../scripts/lib/type-baseline';

const ROOT = 'tests/fixtures/astro-types';

describe('check-astro-types', () => {
  it('reports each mistake where it is in the .astro file, and nothing about the file without one', () => {
    const run = spawnSync('node', ['scripts/check-astro-types.mjs', '--root', ROOT], { encoding: 'utf8' });
    expect(run.stderr).toMatch(/3 files, 4 error\(s\)/);
    expect(run.status).toBe(2);
    const errors = parseTscOutput(run.stdout);
    const lines = readFileSync(`${ROOT}/src/Page.astro`, 'utf8').split('\n');
    expect(errors.map((e) => [e.file, e.code, lines[e.line - 1].trim()])).toEqual([
      ['src/Page.astro', 'TS2339', '<a data-slug={topic.slug}>Follow</a>'],
      ['src/Page.astro', 'TS2304', '<p>({w.tier} 2)</p>'],
      ['src/Page.astro', 'TS2322', '<Card title="One" tier={7} />'],
      ['src/Page.astro', 'TS18047', "button.dataset.on = 'yes';"],
    ]);
  }, 60_000);

  it('is part of the type gate', () => {
    expect(readFileSync('scripts/check-types.ts', 'utf8')).toMatch(/scripts\/check-astro-types\.mjs/);
  });
});
