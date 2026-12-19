/**
 * /social/ keeps a repo-write GitHub token in sessionStorage (security audit
 * 2026-12-19, step 12a):
 *  - no PostHog there: social.astro's parse-time stub must make BaseLayout's
 *    real snippet skip loading the library (run here, not pattern-matched);
 *  - the frame-buster hides the page unless it is the top window;
 *  - the island's isFramed() guard.
 */
import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { isFramed } from '../src/lib/frame-guard';

const layout = readFileSync(resolve(__dirname, '../src/layouts/BaseLayout.astro'), 'utf8');
const social = readFileSync(resolve(__dirname, '../src/pages/social.astro'), 'utf8');

/** Body of the inline script that loads PostHog in BaseLayout. */
function posthogSnippet(): string {
  const m = /<script define:vars=\{\{\s*posthogKey[\s\S]*?\}\}>([\s\S]*?)<\/script>/.exec(layout);
  expect(m, 'PostHog snippet not found in BaseLayout.astro').not.toBeNull();
  return m![1];
}

/** Body of social.astro's inline head script (stub + frame-buster). */
function socialGuard(): string {
  const m = /<script slot="head" is:inline>([\s\S]*?)<\/script>/.exec(social);
  expect(m, 'inline guard script not found in social.astro').not.toBeNull();
  return m![1];
}

function fakeDom(opts: { framed?: boolean; crossOriginTop?: boolean } = {}) {
  const style = { parentNode: { removeChild: vi.fn() } };
  const inserted: unknown[] = [];
  const firstScript = { parentNode: { insertBefore: vi.fn((el: unknown) => inserted.push(el)) } };
  const document = {
    getElementById: vi.fn((id: string) => (id === 'social-antiframe' ? style : null)),
    createElement: vi.fn(() => ({})),
    getElementsByTagName: vi.fn(() => [firstScript]),
  };
  const topLocation = { href: '' };
  const win: Record<string, unknown> = { location: { href: 'https://watchboard.dev/social/' } };
  win.self = win;
  if (opts.crossOriginTop) {
    Object.defineProperty(win, 'top', { get() { throw new Error('cross-origin'); } });
  } else {
    win.top = opts.framed ? { set location(v: string) { topLocation.href = v; } } : win;
  }
  return { document, win, style, inserted, topLocation };
}

function runGuard(dom: ReturnType<typeof fakeDom>) {
  // eslint-disable-next-line no-new-func
  new Function('window', 'document', socialGuard())(dom.win, dom.document);
}

function runPosthog(dom: ReturnType<typeof fakeDom>) {
  const idle = (cb: () => void) => cb();
  // The snippet reads `posthog` as a global once it has set window.posthog.
  const body = `with (window) { ${posthogSnippet()} }`;
  // eslint-disable-next-line no-new-func
  new Function('window', 'document', 'requestIdleCallback', 'posthogKey', 'posthogHost', body)(
    dom.win, dom.document, idle, 'phc_test', 'https://us.i.posthog.com',
  );
}

describe('/social/ without PostHog', () => {
  it('control: on any other page the snippet injects the PostHog library', () => {
    const dom = fakeDom();
    runPosthog(dom);
    expect(dom.document.createElement).toHaveBeenCalledWith('script');
    expect(dom.inserted).toHaveLength(1);
  });

  it('with the stub in place the same snippet loads nothing and init is a no-op', () => {
    const dom = fakeDom();
    runGuard(dom);
    expect(() => runPosthog(dom)).not.toThrow();
    expect(dom.document.createElement).not.toHaveBeenCalled();
    expect(dom.inserted).toHaveLength(0);
    const ph = dom.win.posthog as { capture: unknown; __watchboardDisabled: string };
    expect(typeof ph.capture).toBe('function');
    expect(ph.__watchboardDisabled).toBe('social');
  });
});

describe('/social/ frame-buster', () => {
  it('shows the page as the top window', () => {
    const dom = fakeDom();
    runGuard(dom);
    expect(dom.style.parentNode.removeChild).toHaveBeenCalledWith(dom.style);
  });

  it('stays hidden and breaks out when framed', () => {
    const dom = fakeDom({ framed: true });
    runGuard(dom);
    expect(dom.style.parentNode.removeChild).not.toHaveBeenCalled();
    expect(dom.topLocation.href).toBe('https://watchboard.dev/social/');
  });

  it('stays hidden when a cross-origin parent makes `top` unreadable', () => {
    const dom = fakeDom({ crossOriginTop: true });
    runGuard(dom);
    expect(dom.style.parentNode.removeChild).not.toHaveBeenCalled();
  });

  it('the hiding style comes before the script that removes it', () => {
    expect(social.indexOf('id="social-antiframe"')).toBeLessThan(social.indexOf('<script slot="head" is:inline>'));
    expect(social).toMatch(/<style slot="head" id="social-antiframe" is:inline>html\{display:none !important\}<\/style>/);
  });
});

describe('isFramed', () => {
  it('top window, frame, cross-origin frame, no window', () => {
    const w = {} as { self: unknown; top: unknown };
    w.self = w; w.top = w;
    expect(isFramed(w as never)).toBe(false);
    expect(isFramed({ self: {}, top: {} } as never)).toBe(true);
    const x = { self: {} } as Record<string, unknown>;
    Object.defineProperty(x, 'top', { get() { throw new Error('denied'); } });
    expect(isFramed(x as never)).toBe(true);
    expect(isFramed(undefined)).toBe(false);
  });
});
