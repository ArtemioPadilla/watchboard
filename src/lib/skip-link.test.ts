import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { installSkipLink, prepareSkipTarget, SKIP_TARGET_ID, visibleSkipTarget } from './skip-link';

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

function target(id: string, rendered: boolean) {
  const attrs: Record<string, string> = {};
  let focused = 0;
  return {
    id,
    attrs,
    focused: () => focused,
    getClientRects: () => ({ length: rendered ? 1 : 0 }),
    hasAttribute: (n: string) => n in attrs,
    setAttribute: (n: string, v: string) => { attrs[n] = v; },
    focus: () => { focused++; },
  };
}

function twoLayoutDoc(desktopRendered: boolean) {
  const main = target(SKIP_TARGET_ID, desktopRendered);
  const mobile = target('main-content-mobile', !desktopRendered);
  let onClick: ((e: { preventDefault(): void }) => void) | undefined;
  const doc = {
    getElementById: (id: string) => (id === SKIP_TARGET_ID ? main : null),
    querySelectorAll: () => [mobile],
    querySelector: () => ({ addEventListener: (_t: 'click', l: (e: { preventDefault(): void }) => void) => { onClick = l; } }),
  };
  return { doc, main, mobile, click: () => { let prevented = false; onClick?.({ preventDefault: () => { prevented = true; } }); return prevented; } };
}

describe('skip link on a two-layout page (audit round 3, SEO #2)', () => {
  it('goes to #main-content when it is rendered', () => {
    const { doc, main } = twoLayoutDoc(true);
    expect(visibleSkipTarget(doc)).toBe(main);
  });
  it('goes to the rendered alternative when the desktop layout is hidden', () => {
    const t = twoLayoutDoc(false);
    expect(visibleSkipTarget(t.doc)).toBe(t.mobile);
    installSkipLink(t.doc);
    expect(t.mobile.attrs.tabindex).toBe('-1');
    expect(t.click()).toBe(true);
    expect(t.mobile.focused()).toBe(1);
  });
  it('leaves the default navigation alone on desktop', () => {
    const t = twoLayoutDoc(true);
    installSkipLink(t.doc);
    expect(t.click()).toBe(false);
    expect(t.mobile.focused()).toBe(0);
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
