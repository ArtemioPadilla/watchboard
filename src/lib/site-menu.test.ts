import { existsSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { footerMenu, menuItemOf, moreMenu, siteMenu } from './site-menu';

describe('the site menu', () => {
  it('Spanish goes to the Spanish pages; French and Portuguese keep their own home, topics, map and search', () => {
    expect(siteMenu('es').items.map((i) => i.href)).toEqual(['/es/hoy/', '/es/temas/', '/es/mapa/', '/es/graph/', '/es/search/']);
    expect(siteMenu('en').items.map((i) => i.href)).toEqual(['/today/', '/topics/', '/map/', '/graph/', '/search/']);
    expect(siteMenu('fr').items.map((i) => i.href)).toEqual(['/fr/', '/fr/sujets/', '/fr/carte/', '/graph/', '/fr/search/']);
    expect(siteMenu('pt', '/wb').home).toBe('/wb/pt/');
  });

  it('knows which entry a page belongs to, in either language', () => {
    expect(menuItemOf('/es/hoy/2026-12-22/', '/')).toBe('today');
    expect(menuItemOf('/today/archive/', '/')).toBe('today');
    expect(menuItemOf('/es/temas/', '/')).toBe('topics');
    expect(menuItemOf('/es/graph/', '/')).toBe('graph');
    expect(menuItemOf('/es/', '/')).toBeUndefined();
    expect(menuItemOf('/fr/', '/')).toBe('today');
    expect(menuItemOf('/pt/temas/', '/')).toBe('topics');
    expect(menuItemOf('/wb/search/', '/wb/')).toBe('search');
    expect(menuItemOf('/gaza-war/', '/')).toBeUndefined();
  });
});

/** Pages with no parameters under src/pages, as addresses: `about.astro` → `/about/`. */
function staticPages(dir = 'src/pages', at = '/'): string[] {
  return readdirSync(resolve(dir), { withFileTypes: true }).flatMap((e) => {
    if (e.name.startsWith('[')) return [];
    if (e.isDirectory()) return staticPages(join(dir, e.name), `${at}${e.name}/`);
    if (!e.name.endsWith('.astro')) return [];
    const name = e.name.replace(/\.astro$/, '');
    return [name === 'index' ? at : `${at}${name}/`];
  });
}
const hrefs = (locale: 'en' | 'es' | 'fr' | 'pt') => [...siteMenu(locale).items, ...footerMenu(locale, '/').flatMap((g) => g.links)].map((l) => l.href);

describe('every page has a link that leads to it', () => {
  /** The home pages (the brand in the menu) and what is not for readers: the internal panel, the error page, a redirect. */
  const NOT_LISTED = new Set(['/', '/es/', '/fr/', '/pt/', '/social/', '/404/']);

  it('no public page is an orphan', () => {
    const linked = new Set([...hrefs('en'), ...hrefs('es'), ...hrefs('fr'), ...hrefs('pt')]);
    expect(staticPages().filter((p) => !NOT_LISTED.has(p) && !linked.has(p))).toEqual([]);
  });

  it('and no link leads nowhere', () => {
    const pages = new Set(staticPages());
    for (const locale of ['en', 'es', 'fr', 'pt'] as const) {
      expect(hrefs(locale).filter((h) => h?.startsWith('/') && !pages.has(h)), locale).toEqual([]);
    }
  });

  it('"More" repeats nothing of the bar and leaves the internal panel out', () => {
    const more = moreMenu('es', '/', 554);
    expect(more.map((g) => g.links.map((l) => l.id))).toEqual([
      ['entities', 'storylines', 'coverage', 'videos'],
      ['alerts', 'newsletter', 'rss'],
      ['how', 'methodology', 'corrections', 'status', 'vote', 'embed', 'api', 'privacy'],
    ]);
    expect(more[0].links[0].note).toBe('554 fichas con sus noticias');
    expect(more[1].links[0].href).toBeUndefined();
    expect(more[2].links[0]).toMatchObject({ href: '/es/acerca/', label: 'Cómo funciona' });
    expect(more[2].links[3]).toMatchObject({ href: '/metrics/', hreflang: 'en' });
    expect(hrefs('es')).not.toContain('/social/');
    expect(existsSync('src/pages/social.astro')).toBe(true);
  });
});
