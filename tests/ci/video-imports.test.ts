/**
 * What video/ imports from the rest of the repository starts its type check
 * and its tests. The root check leaves video/ out, so a change to a file the
 * workflow does not list reached the night untested (#867).
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import { parse } from 'yaml';

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.name === 'node_modules' || e.name === 'output' ? [] : e.isDirectory() ? sources(join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [join(dir, e.name)] : []));
}

/** Every file outside video/ that it reaches, through as many imports as it takes. */
function reached(): string[] {
  const seen = new Set<string>();
  const todo = sources('video');
  for (let file = todo.pop(); file; file = todo.pop()) {
    if (seen.has(file)) continue;
    seen.add(file);
    for (const [, to] of readFileSync(file, 'utf8').matchAll(/(?:from|import\()\s*['"](\.[^'"]+)['"]/g)) {
      const at = normalize(join(dirname(file), to));
      const bare = at.replace(/\.js$/, '');
      const found = [at, `${bare}.ts`, `${bare}.tsx`, `${bare}/index.ts`].find((f) => /\.tsx?$/.test(f) && existsSync(f) && statSync(f).isFile());
      if (found) todo.push(found);
    }
  }
  return [...seen].filter((f) => !f.startsWith('video/')).sort();
}

describe('subpackage-types.yml', () => {
  const on = (parse(readFileSync('.github/workflows/subpackage-types.yml', 'utf8')) as { on: Record<'pull_request' | 'push', { paths: string[] }> }).on;
  const files = reached();

  it('video/ reaches files outside it', () => expect(files.length).toBeGreaterThan(10));

  for (const event of ['pull_request', 'push'] as const) {
    it(`${event}: runs when any of them changes`, () => {
      const covered = (f: string): boolean => on[event].paths.some((p) => (p.endsWith('/**') ? f.startsWith(p.slice(0, -2)) : p === f));
      expect(files.filter((f) => !covered(f))).toEqual([]);
    });
  }
});
