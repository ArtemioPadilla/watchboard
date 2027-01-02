import { test, expect, devices, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { TOUR_DONE } from './helpers/hydration';
import { diffAgainstBaseline, normalizeSelector, serializeBaseline, signaturesOf, type AxeBaseline } from './helpers/axe-baseline';

/**
 * Accessibility gate (A11Y-07 / audit A9, docs/reviews/2026-12/audits/
 * accesibilidad-traducciones.md). axe-core runs on the pages the audit
 * measured and the run fails on any violation `e2e/a11y-baseline.json` does
 * not already list — a ratchet, like `npm run check-types`: existing debt is
 * recorded, new debt is refused.
 *
 * Fixed something? Rewrite the baseline and commit it:
 *
 *   AXE_UPDATE_BASELINE=1 npx playwright test e2e/a11y-axe.spec.ts
 *
 * The run also logs the entries that no longer occur, so a stale baseline
 * is visible without failing anyone's PR. Signatures are `rule|selector`
 * with positions and attribute values stripped (e2e/helpers/axe-baseline.ts).
 */

const BASELINE_PATH = fileURLToPath(new URL('./a11y-baseline.json', import.meta.url));
const UPDATE = process.env.AXE_UPDATE_BASELINE === '1';
// WCAG 2.2 AA, the level the audit used (target-size is wcag22aa).
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

const { defaultBrowserType: _browser, ...IPHONE_13 } = devices['iPhone 13'];

interface PageSpec {
  id: string;
  /** Relative to baseURL, or resolved from another page (the event permalink). */
  path: string | ((page: Page) => Promise<string>);
  mobile?: boolean;
  /** Content fetched at runtime: audit only once it is on the page. */
  ready?: string;
  /** Sections whose islands load only when they come into view: go there first. */
  visit?: string[];
}

/** Any event permalink: their markup is one template, the data under it changes daily. */
async function firstEventPath(page: Page): Promise<string> {
  await page.goto('./iran-conflict/', { waitUntil: 'domcontentloaded' });
  const href = await page.locator('a[href*="/iran-conflict/events/"]').first().getAttribute('href');
  expect(href, 'the tracker page links no event permalink').toBeTruthy();
  return `.${new URL(href!, 'http://x').pathname}`;
}

// The pages of the audit's table (§A.1). /metrics/ and the audit page read
// committed JSON at runtime, so `ready` waits for it.
const PAGES: PageSpec[] = [
  { id: 'home', path: './map/', visit: ['#map'] },
  { id: 'home-mobile', path: './map/', mobile: true, visit: ['#map'] },
  { id: 'es-home', path: './es/mapa/', visit: ['#map'] },
  { id: 'tracker', path: './iran-conflict/#map', ready: '.topic-map .leaflet-interactive', visit: ['#sec-timeline', '#sec-map'] },
  { id: 'tracker-mobile', path: './iran-conflict/#map', mobile: true, ready: '.topic-map .leaflet-interactive', visit: ['#sec-timeline', '#sec-map'] },
  // A story that ended opens with its chapters (plan 2.4).
  { id: 'story-mobile', path: './es/world-war-2/', mobile: true, visit: ['#sec-timeline'] },
  { id: 'globe', path: './iran-conflict/globe/' },
  { id: 'globe-mobile', path: './iran-conflict/globe/', mobile: true },
  // A neutral map profile (plan F2/F5): no weapons, no military HUD.
  { id: 'tracker-neutral', path: './mrna-revolution/#map', ready: '.topic-map .leaflet-interactive', visit: ['#sec-timeline', '#sec-map'] },
  { id: 'globe-neutral', path: './mrna-revolution/globe/' },
  { id: 'event', path: firstEventPath },
  { id: 'vote', path: './vote/' },
  { id: 'metrics', path: './metrics/', ready: 'main button' },
  { id: 'breaking-news-audit', path: './breaking-news-audit/', ready: 'main select' },
  { id: 'search', path: './search/' },
  { id: 'today', path: './today/' },
  { id: 'today-mobile', path: './es/hoy/', mobile: true },
  { id: 'topics', path: './topics/' },
  // A story several topics share (plan 5.2).
  { id: 'storyline-mobile', path: './es/hilos/reko-diq-mine-attack/', mobile: true },
  // One of each other kind of page: all at zero since 2026-12-24.
  { id: 'home-page', path: './es/' },
  { id: 'about', path: './es/acerca/' },
  { id: 'report', path: './es/reportar/' },
  { id: 'methodology', path: './methodology/' },
  { id: 'corrections', path: './es/corrections/' },
  { id: 'sources', path: './sources/' },
  { id: 'feeds', path: './feeds/' },
  { id: 'api-mobile', path: './api/', mobile: true },
  { id: 'agents-mobile', path: './skill/', mobile: true },
  { id: 'embeds', path: './es/embeds/' },
  { id: 'region', path: './geo/middle-east/' },
  { id: 'roadmap', path: './roadmap/' },
  { id: 'entity', path: './es/entity/Q22686/' },
];

function readBaseline(): AxeBaseline {
  if (!existsSync(BASELINE_PATH)) {
    if (UPDATE) return {};
    throw new Error(`${BASELINE_PATH} is missing — run with AXE_UPDATE_BASELINE=1 to create it`);
  }
  return JSON.parse(readFileSync(BASELINE_PATH, 'utf8')) as AxeBaseline;
}

/**
 * Every client:load / client:idle island hydrated (Astro drops `ssr` from
 * <astro-island> once it has), then a beat for first effects. Auditing the
 * server HTML alone would miss everything the islands render. The islands that
 * load when seen are a page's `visit`.
 */
async function settle(page: Page): Promise<void> {
  await expect
    .poll(() => page.locator('astro-island[ssr][client="load"], astro-island[ssr][client="idle"]').count(), {
      timeout: 120_000,
      message: 'islands never hydrated',
    })
    .toBe(0);
  await page.waitForTimeout(2_000);
}

/**
 * Nothing part-way through appearing. A story card fades in for 0.3 s when the
 * home map puts the day's stories in order, a second or so after it loads;
 * measured then, its text is a blend with what is behind (the LIVE badge read
 * 3.7:1 instead of 5.8:1, on both attempts of one CI run).
 */
async function atRest(page: Page): Promise<void> {
  await page.waitForTimeout(2_000);
  await page.waitForFunction(() => document.getAnimations().every((a) => !(a instanceof CSSAnimation) || a.playState !== 'running' || a.effect?.getComputedTiming().endTime === Infinity));
}

for (const spec of PAGES) {
  test.describe(`axe: ${spec.id}`, () => {
    if (spec.mobile) test.use(IPHONE_13);
    else test.use({ viewport: { width: 1440, height: 900 } });

    test(`${spec.id} has no accessibility violation outside the baseline`, async ({ page }) => {
      await page.addInitScript(TOUR_DONE);
      // Like the tour, the globe's first-visit gesture hint is on screen for
      // 3 s and fading: whether axe catches it mid-fade is a coin toss.
      await page.addInitScript(() => localStorage.setItem('globe-hint-iran-conflict', '1'));
      const path = typeof spec.path === 'string' ? spec.path : await spec.path(page);
      await page.goto(path, { waitUntil: 'load' });
      await settle(page);
      for (const section of spec.visit ?? []) {
        await page.locator(section).evaluate((el) => el.scrollIntoView({ behavior: 'instant' }));
        await expect(page.locator(`${section} astro-island[ssr]`)).toHaveCount(0, { timeout: 60_000 });
      }
      if (spec.ready) await expect(page.locator(spec.ready).first()).toBeVisible({ timeout: 60_000 });
      await atRest(page);

      const results = await new AxeBuilder({ page }).withTags(TAGS).analyze();
      // A run that checked nothing would pass any baseline.
      expect(results.passes.length, 'axe evaluated no rule on the page').toBeGreaterThan(0);

      const current = signaturesOf(results.violations);
      const baseline = readBaseline();

      if (UPDATE) {
        // Serial within this file (one worker), so read-modify-write is safe.
        baseline[spec.id] = current;
        writeFileSync(BASELINE_PATH, serializeBaseline(baseline));
        console.log(`[axe] ${spec.id}: wrote ${current.length} signature(s)`);
        return;
      }

      const { added, fixed } = diffAgainstBaseline(current, baseline[spec.id]);
      if (fixed.length) {
        console.log(
          `[axe] ${spec.id}: ${fixed.length} baseline entr${fixed.length === 1 ? 'y' : 'ies'} no longer occur — ` +
            `run AXE_UPDATE_BASELINE=1 npx playwright test e2e/a11y-axe.spec.ts and commit the result:\n  ` +
            fixed.join('\n  '),
        );
      }
      const detail = added.map((sig) => {
        const rule = sig.split('|')[0];
        const v = results.violations.find((x) => x.id === rule);
        const node = v?.nodes.find((n) => sig.endsWith(`|${normalizeSelector(n.target.join(' >>> '))}`));
        return `${sig}\n    ${v?.help ?? ''} (${v?.impact ?? '?'}) ${v?.helpUrl ?? ''}\n    ${node?.html.slice(0, 200) ?? ''}\n    ${node?.failureSummary?.replace(/\s+/g, ' ') ?? ''}`;
      });
      expect(detail, `new accessibility violations on ${spec.id} (${page.url()})`).toEqual([]);
    });
  });
}
