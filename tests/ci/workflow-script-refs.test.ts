/**
 * Every `scripts/…` file a workflow names exists. A step that imports a
 * deleted script is dead code at best (hourly-scan.yml kept two `if: false`
 * X steps importing the long-gone scripts/hourly-post.js) and a red run the
 * day someone re-enables it.
 */
import { describe, it, expect } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '..', '..');
const WORKFLOWS = path.join(ROOT, '.github/workflows');
const REF = /scripts\/[A-Za-z0-9_./-]+\.(?:ts|js|mjs|sh|py)\b/g;

describe('workflow script references', () => {
  it('every scripts/ path a workflow names exists (a .js import may resolve to its .ts source)', () => {
    const missing: string[] = [];
    let refs = 0;
    for (const file of readdirSync(WORKFLOWS).filter((f) => /\.ya?ml$/.test(f))) {
      const text = readFileSync(path.join(WORKFLOWS, file), 'utf8');
      for (const ref of new Set(text.match(REF) ?? [])) {
        refs++;
        const abs = path.join(ROOT, ref);
        const asTs = abs.replace(/\.js$/, '.ts');
        if (!existsSync(abs) && !existsSync(asTs)) missing.push(`${file}: ${ref}`);
      }
    }
    expect(refs).toBeGreaterThan(50);
    expect(missing).toEqual([]);
  });
});
