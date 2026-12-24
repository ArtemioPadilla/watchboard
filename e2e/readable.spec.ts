import { test, expect, type Page } from '@playwright/test';

/**
 * Plan 6.1: nothing a reader sees is under 12 px, what is meant to be read is
 * 16 px, and nothing keeps moving on a page unless something is loading. And
 * the page is never wider than the phone, zoomed or with larger text included.
 * Measured on the page as drawn, in a phone and a computer: a rule in a
 * stylesheet says nothing about the inline style that wins over it.
 */
const TOUR_DONE = () => {
  const done = JSON.stringify({ completed: true, completedAt: '2026-01-01T00:00:00.000Z', replayCount: 0 });
  localStorage.setItem('watchboard-tour-desktop-v1', done);
  localStorage.setItem('watchboard-tour-mobile-v1', done);
};

/** Pages made to be read: their paragraphs are 16 px. */
const READING = [
  'today/', 'es/hoy/', 'iran-conflict/', 'es/mexico/', 'world-war-2/', 'bts/', 'topics/', 'storylines/', 'entity/', 'coverage/',
  'methodology/', 'corrections/', 'about/', 'guide/', 'briefing/2026-12-20/', 'iran-conflict/about/', 'privacy/',
  'world-war-2/events/1940-06-10-italy-enters-war/', 'es/hilos/reko-diq-mine-attack/',
];
/** Lists, maps and tools: no paragraph rule, the same floor. */
const TOOLS = ['#map', 'iran-conflict/globe/', 'metrics/', 'breaking-news-audit/', 'graph/', 'es/graph/?node=e:Q30', 'search/', 'geo/', 'vote/', 'feeds/', 'sources/', 'newsletter/', 'skill/', 'videos/', 'es/videos/', 'embed/iran-conflict/'];

const VIEWPORTS = { desktop: { width: 1280, height: 800 }, phone: { width: 390, height: 844 } } as const;

interface Measured { tiny: string[]; small: string[]; moving: string[]; wide: string[] }

function measure(page: Page): Promise<Measured> {
  return page.evaluate(() => {
    const visible = (e: Element) => e.checkVisibility({ opacityProperty: true, visibilityProperty: true });
    const name = (e: Element) => `${e.tagName.toLowerCase()}.${[...e.classList].filter((c) => !c.startsWith('astro-')).join('.')}`;
    const skip = 'script, style, noscript, astro-dev-toolbar, vite-error-overlay, .leaflet-tile-pane';
    const tiny = new Set<string>(), small = new Set<string>();
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walk.nextNode()) {
      const text = (walk.currentNode as Text).data.trim(), e = walk.currentNode.parentElement;
      if (!text || !e || e.closest(skip) || !visible(e)) continue;
      const px = parseFloat(getComputedStyle(e).fontSize);
      if (px < 11.99) tiny.add(`${name(e)} ${px}px «${text.slice(0, 40)}»`);
    }
    for (const e of document.querySelectorAll('main p, main li, main dd, main blockquote')) {
      // A paragraph laid out as a row holds controls (the source, the calendar link), not prose.
      if (e.closest(skip) || !visible(e) || e.querySelector('p, ul, ol, div, li') || getComputedStyle(e).display === 'flex') continue;
      const text = (e as HTMLElement).innerText.trim();
      const px = parseFloat(getComputedStyle(e).fontSize);
      if (text.length >= 140 && px < 15.99) small.add(`${name(e)} ${px}px «${text.slice(0, 40)}»`);
    }
    const moving = document.getAnimations()
      .filter((a) => a.playState === 'running' && a.effect?.getComputedTiming().iterations === Infinity)
      .map((a) => { const el = (a.effect as KeyframeEffect).target; return `${(a as CSSAnimation).animationName ?? 'script'} on ${el ? name(el) : '?'}`; });
    return { tiny: [...tiny], small: [...small], moving, wide: [] };
  });
}

/**
 * What stands past the right edge of a screen `width` px wide. `body` clips
 * what does not fit, so its scrollWidth says "fits" whatever happens: until
 * 2026-12-22 this test read that, while on a small phone the language and the
 * bell were off the screen. What scrolls or is cut inside its own box is fine.
 */
function pastTheEdge(page: Page, width: number): Promise<string[]> {
  return page.evaluate(async (w) => {
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const boxed = (e: Element) => {
      for (let a = e.parentElement; a && a !== document.body; a = a.parentElement) if (getComputedStyle(a).overflowX !== 'visible') return true;
      return false;
    };
    const out: string[] = [];
    for (const e of document.querySelectorAll('body *:not(script, style, astro-dev-toolbar)')) {
      const box = e.getBoundingClientRect();
      if (box.width && box.height && box.right > w + 1 && !boxed(e)) out.push(`${e.tagName.toLowerCase()}.${[...e.classList].filter((c) => !c.startsWith('astro-')).join('.')} +${Math.round(box.right - w)} «${(e.textContent ?? '').trim().slice(0, 30)}»`);
    }
    return out.slice(0, 5);
  }, width);
}

/** A phone of 360 px at 100, 112 and 130 % zoom, and text at 125 and 150 %. */
const PHONES: { width: number; text?: number }[] = [{ width: 360 }, { width: 320 }, { width: 280 }, { width: 360, text: 20 }, { width: 360, text: 24 }];

async function wideOnPhones(page: Page): Promise<string[]> {
  const out: string[] = [];
  const height = VIEWPORTS.phone.height;
  for (const { width, text } of PHONES) {
    await page.setViewportSize({ width, height });
    await page.evaluate((px) => document.documentElement.style.setProperty('font-size', px ? `${px}px` : ''), text ?? 0);
    out.push(...(await pastTheEdge(page, width)).map((x) => `${width}px${text ? ` text ${text}` : ''}: ${x}`));
    // The language and the bell, side by side and both on the screen.
    const menu = await page.evaluate(() => {
      const right = (s: string) => [...document.querySelectorAll(s)].map((e) => e.getBoundingClientRect()).find((b) => b.width);
      return { lang: right('.sh a[hreflang]')?.right, bell: right('.push-bell-btn')?.left };
    });
    if (menu.lang && menu.bell && menu.lang > menu.bell) out.push(`${width}px${text ? ` text ${text}` : ''}: the language is ${Math.round(menu.lang - menu.bell)} px under the bell`);
  }
  await page.evaluate(() => document.documentElement.style.removeProperty('font-size'));
  await page.setViewportSize(VIEWPORTS.phone);
  return out;
}

// Four walks that need nothing from each other: side by side they take half,
// and one that fails is tried again alone, not with the other 34 pages.
test.describe.configure({ mode: 'parallel' });

for (const [device, viewport] of Object.entries(VIEWPORTS)) {
  test.describe(device, () => {
    test.use({ viewport, isMobile: device === 'phone', hasTouch: device === 'phone' });
    test.beforeEach(async ({ page }) => { await page.addInitScript(TOUR_DONE); });

    for (const [what, paths] of Object.entries({ 'pages to read': READING, 'lists, maps and tools': TOOLS })) test(`${what}: nothing under 12 px, text to read at 16, nothing moving for ever, nothing wider than the screen`, async ({ page }) => {
      test.setTimeout(300_000);
      const found: Record<string, Partial<Measured>> = {};
      for (const path of paths) {
        await page.goto(`./${path}`, { waitUntil: 'load' });
        // What is loading may move: wait until it has finished.
        let m!: Measured;
        await expect(async () => {
          m = await measure(page);
          expect(m.moving, path).toEqual([]);
        }).toPass({ timeout: 30_000 });
        const wrong: Partial<Measured> = {};
        if (m.tiny.length) wrong.tiny = m.tiny.slice(0, 8);
        if (m.small.length && READING.includes(path)) wrong.small = m.small.slice(0, 8);
        const wide = [...await pastTheEdge(page, viewport.width), ...(device === 'phone' ? await wideOnPhones(page) : [])];
        if (wide.length) wrong.wide = wide.slice(0, 12);
        if (Object.keys(wrong).length) found[path] = wrong;
      }
      expect(found).toEqual({});
    });
  });
}
