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
import { subjectRedirects } from '../src/lib/subjects-node';
import fs from 'node:fs';
import path from 'node:path';
import { getSeoIndex } from '../src/lib/seo-index';
import { briefingIndexable } from '../src/lib/seo';
import { SITE_LAUNCH_DAY } from '../src/lib/event-page';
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

  // Ontology ON-10: only entities over the SEO guard have a page, and the
  // sitemap lists exactly those pages, in English and Spanish.
  it('the sitemap lists exactly the entity pages that were built', () => {
    const ids = [...index!.entityPages!.keys()];
    expect(ids.length).toBeGreaterThan(0);
    const expected = new Set(ids.flatMap((id) => [`${SITE}/entity/${id}/`, `${SITE}/es/entity/${id}/`]));
    const entries = sitemapEntries(sitemapXml());
    const inSitemap = new Set([...entries.keys()].filter((u) => /^https:\/\/watchboard\.dev\/(es\/)?entity\/[^/]+\/$/.test(u)));
    expect([...inSitemap].sort()).toEqual([...expected].sort());
    for (const id of ids) {
      expect(fs.existsSync(path.join(DIST, 'entity', id, 'index.html')), `entity/${id}`).toBe(true);
      expect(fs.existsSync(path.join(DIST, 'es', 'entity', id, 'index.html')), `es/entity/${id}`).toBe(true);
    }
    const built = fs.readdirSync(path.join(DIST, 'entity')).filter((d) => fs.existsSync(path.join(DIST, 'entity', d, 'index.html')));
    // A name we follow has its topic's page: its old address only goes there, in both languages.
    const moved = subjectRedirects(process.cwd());
    const followed = Object.keys(moved).filter((p) => p.startsWith('/entity/')).map((p) => p.split('/')[2]);
    expect(built.sort()).toEqual([...ids, ...followed].sort());
    for (const [from, to] of Object.entries(moved)) {
      expect(fs.readFileSync(path.join(DIST, from, 'index.html'), 'utf8'), from).toMatch(new RegExp(`http-equiv="refresh" content="0;url=${to}"`));
      expect(fs.existsSync(path.join(DIST, to, 'index.html')), to).toBe(true);
    }
    const first = entries.get(`${SITE}/es/entity/${ids[0]}/`)!;
    expect(first).toMatch(/<lastmod>\d{4}-\d{2}-\d{2}/);
    expect(first).toMatch(/hreflang="x-default" href="https:\/\/watchboard\.dev\/entity\//);
    expect(first).not.toMatch(/hreflang="fr"/);
  });

  // Plan 3.2: an event has a page in Spanish only while its text is translated.
  it('every event in Spanish was built, and is in the sitemap beside its English page', () => {
    const events = [...index!.spanishEvents!];
    expect(events.length).toBeGreaterThan(0);
    const missing = events.filter((at) => !fs.existsSync(path.join(DIST, 'es', at, 'index.html')));
    expect(missing).toEqual([]);
    const thin = new Set([...index!.trackers.values()].filter((t) => t.thin).map((t) => t.slug));
    const at = events.find((e) => !thin.has(e.split('/')[1]))!;
    const pair = { en: SITE + at, es: `${SITE}/es${at}`, 'x-default': SITE + at };
    expect(hreflangs(page(`es${at}index.html`))).toEqual(pair);
    expect(hreflangs(page(`${at.slice(1)}index.html`))).toEqual(pair);
    const entry = sitemapEntries(sitemapXml()).get(pair.es);
    expect(entry, pair.es).toMatch(/hreflang="en"/);
  });

  it('an entity page has its own canonical and the en/es/x-default set', () => {
    const id = [...index!.entityPages!.keys()][0];
    for (const loc of ['', 'es/']) {
      const html = page(`${loc}entity/${id}/index.html`);
      expect(canonicals(html)).toEqual([`${SITE}/${loc}entity/${id}/`]);
      expect(hreflangs(html)).toEqual({
        en: `${SITE}/entity/${id}/`,
        es: `${SITE}/es/entity/${id}/`,
        'x-default': `${SITE}/entity/${id}/`,
      });
    }
  });

  // Audit round 3, SEO #4: historical or one-event briefings were indexed as
  // NewsArticles dated on the historical day.
  it('briefings: only 2026 days with 3+ events are indexed and in the sitemap; none is a NewsArticle', () => {
    const entries = sitemapEntries(sitemapXml());
    const dir = path.join(DIST, 'briefing');
    const days = fs.readdirSync(dir).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d));
    expect(days.length).toBeGreaterThan(100);
    let indexed = 0;
    for (const day of days) {
      const html = page(`briefing/${day}/index.html`);
      const expected = briefingIndexable(day, index!.briefingEvents?.get(day) ?? 0);
      expect(robots(html) === undefined, day).toBe(expected);
      expect(entries.has(`${SITE}/briefing/${day}/`), `${day} in sitemap`).toBe(expected);
      expect(canonicals(html), day).toEqual([`${SITE}/briefing/${day}/`]);
      expect(html, day).not.toContain('"@type":"NewsArticle"');
      if (expected) indexed++;
    }
    expect(indexed).toBeGreaterThan(0);
    expect(indexed).toBeLessThan(days.length / 2);
  });

  // Audit round 3, SEO #3: 56 % of event pages had no datePublished.
  it('a 2026 event page declares datePublished', () => {
    const dir = path.join(DIST, healthy, 'events');
    const recent = fs.readdirSync(dir).filter((d) => d >= SITE_LAUNCH_DAY).slice(-20);
    const moved = new Set((JSON.parse(fs.readFileSync('src/data/moved-events.json', 'utf8')) as { tracker: string; day: string; from: string }[]).filter((m) => m.tracker === healthy).map((m) => `${m.day}-${m.from}`));
    expect(recent.length).toBeGreaterThan(0);
    for (const d of recent) {
      const html = page(`${healthy}/events/${d}/index.html`);
      // The old address of an event merged into another (src/data/moved-events.json) only sends the reader on.
      if (moved.has(d)) { expect(html, d).toContain('http-equiv="refresh"'); continue; }
      expect(html, d).toMatch(/"datePublished":"\d{4}-\d{2}-\d{2}/);
      expect(html, d).toMatch(/<meta property="article:published_time" content="\d{4}-\d{2}-\d{2}/);
    }
  });
});
