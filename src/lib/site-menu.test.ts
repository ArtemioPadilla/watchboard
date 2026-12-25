import { describe, expect, it } from 'vitest';
import { menuItemOf, siteMenu } from './site-menu';

describe('the site menu', () => {
  it('Spanish goes to the Spanish pages; French and Portuguese keep their own home, map and search', () => {
    expect(siteMenu('es').items.map((i) => i.href)).toEqual(['/es/hoy/', '/es/temas/', '/es/mapa/', '/es/search/']);
    expect(siteMenu('en').items.map((i) => i.href)).toEqual(['/today/', '/topics/', '/map/', '/search/']);
    expect(siteMenu('fr').items.map((i) => i.href)).toEqual(['/today/', '/topics/', '/fr/carte/', '/fr/search/']);
    expect(siteMenu('pt', '/wb').home).toBe('/wb/pt/');
  });

  it('knows which entry a page belongs to, in either language', () => {
    expect(menuItemOf('/es/hoy/2026-12-22/', '/')).toBe('today');
    expect(menuItemOf('/today/archive/', '/')).toBe('today');
    expect(menuItemOf('/es/temas/', '/')).toBe('topics');
    expect(menuItemOf('/fr/', '/')).toBeUndefined();
    expect(menuItemOf('/wb/search/', '/wb/')).toBe('search');
    expect(menuItemOf('/gaza-war/', '/')).toBeUndefined();
  });
});
