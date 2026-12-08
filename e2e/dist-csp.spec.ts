import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test, expect, type Page } from '@playwright/test';
import { TOUR_DONE } from './helpers/hydration';

/**
 * The built site, as published, with its hash-based CSP.
 *
 * Every other spec runs against `astro dev`, whose pages still carry
 * `'unsafe-inline'`: scripts/csp-hashes.ts only rewrites `dist/`. So an inline
 * script edited after the hashes were computed, or a new one they never saw,
 * is refused by the browser in production and by nothing in CI — the page
 * just quietly loses that script (#241). This spec loads a spread of built
 * pages and fails on any CSP violation.
 *
 * Runs only with E2E_TARGET=dist, against a server for the built site
 * (`astro preview` in the dist job of e2e.yml). E2E_DIST_DIR points at the
 * build output when it is not ./dist.
 */
const ON_DIST = process.env.E2E_TARGET === 'dist';
const DIST_DIR = process.env.E2E_DIST_DIR ?? 'dist';

/** First event page the build produced for `tracker`, if any. */
function firstEventPath(tracker: string): string | null {
  try {
    const slug = readdirSync(join(DIST_DIR, tracker, 'events')).sort()[0];
    return slug ? `./${tracker}/events/${slug}/` : null;
  } catch {
    return null;
  }
}

const PAGES = [
  './',
  './iran-conflict/',
  './iran-conflict/globe/',
  './iran-conflict/about/',
  './es/iran-conflict/',
  // Not /embed/: that page does not use BaseLayout and ships no CSP meta at
  // all, so on GitHub Pages (which sends no headers) it runs with no policy.
  // It belongs here once it has one.
  './search/',
  './metrics/',
  './breaking-news-audit/',
  './roadmap/',
  './sources/',
  './briefing/',
  firstEventPath('iran-conflict'),
].filter((p): p is string => p !== null);

interface Violation {
  directive: string;
  blocked: string;
  sample: string;
  source: string;
}

/** Records every `securitypolicyviolation` from document creation onwards, parse-time refusals included. */
const COLLECT_VIOLATIONS = () => {
  const w = window as unknown as { __cspViolations: unknown[] };
  w.__cspViolations = [];
  document.addEventListener('securitypolicyviolation', (e) => {
    w.__cspViolations.push({
      directive: e.effectiveDirective,
      blocked: e.blockedURI,
      sample: e.sample,
      source: `${e.sourceFile}:${e.lineNumber}`,
    });
  });
};

async function violations(page: Page): Promise<Violation[]> {
  return page.evaluate(() => (window as unknown as { __cspViolations: Violation[] }).__cspViolations ?? []);
}

test.describe('built site: CSP', () => {
  test.skip(!ON_DIST, 'needs the built site (E2E_TARGET=dist); the dev server does not serve hashed CSP');

  test.beforeEach(async ({ page }) => {
    await page.addInitScript(TOUR_DONE);
    await page.addInitScript(COLLECT_VIOLATIONS);
  });

  // Without this a detector that never fires would pass every page below.
  test('the detector sees a refused inline script', async ({ page }) => {
    await page.goto('./', { waitUntil: 'load' });
    await page.evaluate(() => {
      const s = document.createElement('script');
      s.textContent = 'window.__cspControlRan = true;';
      document.head.appendChild(s);
    });
    await expect.poll(async () => (await violations(page)).length).toBeGreaterThan(0);
    expect(await page.evaluate(() => (window as unknown as { __cspControlRan?: boolean }).__cspControlRan)).toBeUndefined();
  });

  for (const path of PAGES) {
    test(`no CSP violation on ${path}`, async ({ page }) => {
      const consoleCsp: string[] = [];
      page.on('console', (msg) => {
        if (/Content Security Policy/i.test(msg.text())) consoleCsp.push(msg.text());
      });

      const res = await page.goto(path, { waitUntil: 'load' });
      expect(res?.status(), `${path} did not load`).toBeLessThan(400);

      // The policy must be the hashed one, or "no violations" proves nothing:
      // with 'unsafe-inline' still in script-src every inline script runs.
      const meta = page.locator('meta[http-equiv="Content-Security-Policy"]');
      expect(await meta.count(), `${path} has no CSP meta; GitHub Pages sends no CSP header, so the page has no policy`).toBeGreaterThan(0);
      const policy = await meta.first().getAttribute('content');
      const scriptSrc = /script-src([^;]*)/.exec(policy ?? '')?.[1] ?? '';
      expect(scriptSrc, `${path}: script-src still allows 'unsafe-inline' — csp-hashes.ts did not run`).not.toContain("'unsafe-inline'");
      expect(scriptSrc, `${path}: no script hashes in the policy`).toContain("'sha256-");

      // Islands hydrate on idle and lazy chunks load after `load`; give them a
      // moment to run (and to be refused) before reading the record.
      await page.waitForTimeout(3_000);

      const seen = await violations(page);
      expect(seen, `${path}: CSP violations\n${JSON.stringify(seen, null, 2)}`).toEqual([]);
      expect(consoleCsp, `${path}: CSP messages in the console`).toEqual([]);
    });
  }
});
