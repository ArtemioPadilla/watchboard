/**
 * SEO checks against the built site (F-03, F-09, E6-03).
 *
 * Runs only when `dist/` holds a build: a plain `npm test` skips it with a
 * message, and build-check.yml runs it right after `npm run build`, where dist
 * is guaranteed (the step before fails the job otherwise). The pure rules are
 * covered by src/lib/seo.test.ts; this file proves the layout and the sitemap
 * integration actually emit them.
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { getSeoIndex } from '../src/lib/seo-index';
import { canonicals, fullHreflangSet, hreflangs, robots } from './helpers/html-head';

const DIST = path.resolve(process.cwd(), 'dist');
const SITE = 'https://watchboard.dev';
const hasDist = fs.existsSync(path.join(DIST, 'index.html'));

if (!hasDist) {
  console.warn('[seo-build.test] skipped: no dist/index.html — run `npm run build` first (CI runs this in build-check.yml).');
}

function page(rel: string): string {
  const file = path.join(DIST, rel);
  if (!fs.existsSync(file)) throw new Error(`missing built page ${rel}`);
  return fs.readFileSync(file, 'utf8');
}

function sitemapXml(): string {
  const files = fs.readdirSync(DIST).filter((f) => /^sitemap-\d+\.xml$/.test(f));
  if (files.length === 0) throw new Error('no dist/sitemap-N.xml — the sitemap integration wrote nothing');
  return files.map((f) => fs.readFileSync(path.join(DIST, f), 'utf8')).join('\n');
}

function sitemapEntries(xml: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of xml.matchAll(/<url>([\s\S]*?)<\/url>/g)) {
    const loc = m[1].match(/<loc>([^<]+)<\/loc>/)?.[1];
    if (loc) out.set(loc, m[1]);
  }
  return out;
}

describe.skipIf(!hasDist)('built site SEO', () => {
  const index = hasDist ? getSeoIndex() : undefined;
  const healthy = 'iran-conflict';

  it('the canonical of /es/x/ is /es/x/ and the hreflang set is complete', () => {
    for (const loc of ['', 'es/', 'fr/', 'pt/']) {
      const html = page(`${loc}${healthy}/index.html`);
      expect(canonicals(html)).toEqual([`${SITE}/${loc}${healthy}/`]);
      expect(hreflangs(html)).toEqual(fullHreflangSet(SITE, `/${healthy}/`));
    }
  });

  it('every home page carries the full hreflang set and a self canonical', () => {
    for (const loc of ['', 'es/', 'fr/', 'pt/']) {
      const html = page(`${loc}index.html`);
      expect(canonicals(html)).toEqual([`${SITE}/${loc}`]);
      expect(hreflangs(html)).toEqual(fullHreflangSet(SITE, '/'));
    }
  });

  it('tracker titles carry the brand', () => {
    expect(page(`${healthy}/index.html`)).toMatch(/<title>[^<]*Watchboard[^<]*<\/title>/);
    expect(page(`es/${healthy}/index.html`)).toMatch(/<title>[^<]*Watchboard[^<]*<\/title>/);
  });

  it('an event page has exactly one canonical, its own URL', () => {
    const dir = path.join(DIST, healthy, 'events');
    const first = fs.readdirSync(dir).find((d) => fs.existsSync(path.join(dir, d, 'index.html')));
    expect(first).toBeTruthy();
    expect(canonicals(page(`${healthy}/events/${first}/index.html`))).toEqual([`${SITE}/${healthy}/events/${first}/`]);
  });

  it('the 404 page is noindex and has no canonical', () => {
    const html = page('404.html');
    expect(robots(html)).toMatch(/noindex/);
    expect(canonicals(html)).toEqual([]);
    expect(Object.keys(hreflangs(html))).toEqual([]);
  });

  it('thin trackers are noindex in every locale; healthy ones are not', () => {
    expect(robots(page(`${healthy}/index.html`))).toBeUndefined();
    const thin = [...index!.trackers.values()].filter((t) => t.thin);
    // May be empty on a given day; the rule is unit-tested in src/lib/seo.test.ts.
    for (const t of thin) {
      for (const loc of ['', 'es/']) {
        const rel = `${loc}${t.slug}/index.html`;
        if (!fs.existsSync(path.join(DIST, rel))) continue;
        expect(robots(page(rel)), rel).toMatch(/noindex/);
      }
    }
  });

  it('the sitemap has lastmod and xhtml:link, and no thin tracker', () => {
    const xml = sitemapXml();
    const entries = sitemapEntries(xml);
    expect(entries.size).toBeGreaterThan(1000);

    const dash = entries.get(`${SITE}/es/${healthy}/`);
    expect(dash, 'healthy tracker in the sitemap').toBeTruthy();
    expect(dash).toMatch(/<lastmod>\d{4}-\d{2}-\d{2}/);
    expect(dash).toMatch(/<xhtml:link rel="alternate" hreflang="x-default" href="https:\/\/watchboard\.dev\/iran-conflict\/"\s*\/>/);
    expect(entries.get(`${SITE}/`)).toMatch(/<lastmod>/);

    const withLastmod = [...entries.values()].filter((e) => e.includes('<lastmod>')).length;
    expect(withLastmod / entries.size).toBeGreaterThan(0.5);

    for (const t of index!.trackers.values()) {
      if (!t.thin) continue;
      for (const loc of ['', 'es/', 'fr/', 'pt/']) {
        expect(entries.has(`${SITE}/${loc}${t.slug}/`), `${loc}${t.slug} in sitemap`).toBe(false);
      }
    }
    expect([...entries.keys()].some((u) => /\/404\/?$/.test(u))).toBe(false);
  });
});
