import { describe, expect, it } from 'vitest';
import { backTo, CHOSEN_KEY, wayBack } from './language-memory';
import { readFileSync } from 'node:fs';

describe('the language a reader comes from', () => {
  it('leads back to it from a page in another', () => {
    expect(wayBack('en', 'fr', null)).toBe('fr');
    expect(wayBack('en', null, 'pt')).toBe('pt');
    // Pressed "EN" since then.
    expect(wayBack('en', 'en', 'en')).toBeNull();
    expect(wayBack('en', 'fr', 'es')).toBe('fr');
  });

  it('the way out of the 3D globe is the same topic in that language', () => {
    expect(backTo('es', '/hormuz-food-security-crisis/', '/')).toBe('/es/hormuz-food-security-crisis/');
    expect(backTo('fr', '/wb/iran-conflict/', '/wb')).toBe('/wb/fr/iran-conflict/');
  });

  it('and to nothing where there is none, or the page is in it', () => {
    expect(wayBack('en', null, null)).toBeNull();
    expect(wayBack('fr', 'fr', 'fr')).toBeNull();
    expect(wayBack('en', 'xx', null)).toBeNull();
  });
});

describe('the home page opens in the language that was chosen', () => {
  /** The inline script of HomePage.astro, run against a page. */
  const go = (chosen: string | null, url = { search: '', hash: '' }): string | null => {
    const src = readFileSync('src/components/static/HomePage.astro', 'utf8');
    const body = /<script is:inline data-chosen-language[^>]*>([\s\S]*?)<\/script>/.exec(src)![1];
    let to: string | null = null;
    new Function('localStorage', 'location', 'home', body)({ getItem: (k: string) => (k === CHOSEN_KEY ? chosen : null) }, { ...url, replace: (x: string) => { to = x; } }, '/');
    return to;
  };

  it('only when it was chosen, never by the browser', () => {
    expect(go('es')).toBe('/es/');
    expect(go('fr', { search: '?utm_source=x', hash: '#a' })).toBe('/fr/?utm_source=x#a');
    expect(go('en')).toBeNull();
    expect(go(null)).toBeNull();
    expect(go('de')).toBeNull();
  });
});
