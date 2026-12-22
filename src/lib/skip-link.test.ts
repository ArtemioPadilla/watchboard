import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { prepareSkipTarget, SKIP_TARGET_ID } from './skip-link';

function fakeDoc(attrs: Record<string, string> | null) {
  return {
    getElementById: (id: string) =>
      id === SKIP_TARGET_ID && attrs
        ? { hasAttribute: (n: string) => n in attrs, setAttribute: (n: string, v: string) => { attrs[n] = v; } }
        : null,
  };
}

describe('prepareSkipTarget', () => {
  it('makes <main id="main-content"> focusable without putting it in the Tab order', () => {
    const attrs: Record<string, string> = {};
    expect(prepareSkipTarget(fakeDoc(attrs))).toBe(true);
    expect(attrs.tabindex).toBe('-1');
  });

  it('leaves an explicit tabindex alone', () => {
    const attrs: Record<string, string> = { tabindex: '0' };
    prepareSkipTarget(fakeDoc(attrs));
    expect(attrs.tabindex).toBe('0');
  });

  it('reports a page with no target', () => {
    expect(prepareSkipTarget(fakeDoc(null))).toBe(false);
  });
});

describe('skip link wiring', () => {
  const SRC = fileURLToPath(new URL('..', import.meta.url));

  it('BaseLayout runs prepareSkipTarget', () => {
    const layout = readFileSync(join(SRC, 'layouts/BaseLayout.astro'), 'utf8');
    expect(layout).toMatch(/href="#main-content"/);
    expect(layout).toMatch(/prepareSkipTarget\(document\)/);
  });

  // A page whose BaseLayout skip link points at nothing is a dead link for
  // exactly the users it exists for.
  it('every page on BaseLayout has an element with id="main-content"', () => {
    const pages: string[] = [];
    const walk = (dir: string) => {
      for (const f of readdirSync(dir)) {
        const p = join(dir, f);
        if (statSync(p).isDirectory()) walk(p);
        else if (p.endsWith('.astro')) pages.push(p);
      }
    };
    walk(join(SRC, 'pages'));
    const missing = pages.filter((p) => {
      const src = readFileSync(p, 'utf8');
      if (!src.includes('BaseLayout')) return false;
      if (src.includes('id="main-content"')) return false;
      // A thin page (geo, /today/, /es/hoy/…) renders one static component
      // that carries the target itself.
      return ![...src.matchAll(/^import (\w+) from '[./]+(components\/static\/\w+\.astro)'/gm)].some(
        ([, name, file]) => src.includes(`<${name}`) && readFileSync(join(SRC, file), 'utf8').includes('id="main-content"'),
      );
    });
    expect(missing.map((p) => p.slice(SRC.length))).toEqual([]);
  });
});
