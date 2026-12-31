import { describe, expect, it } from 'vitest';
import { languageLinks } from './language-links';

const SLUGS = new Set(['gaza-war', 'iran-conflict']);

describe('languageLinks', () => {
  it('a dashboard links its four locales, marking the current one', () => {
    const links = languageLinks({ pathname: '/es/gaza-war/', basePath: '/', localizedSlugs: SLUGS });
    expect(links.map((l) => [l.locale, l.href, l.current])).toEqual([
      ['en', '/gaza-war/', false],
      ['es', '/es/gaza-war/', true],
      ['fr', '/fr/gaza-war/', false],
      ['pt', '/pt/gaza-war/', false],
    ]);
  });

  it('an English-only event page offers its tracker dashboard in the other languages', () => {
    const links = languageLinks({ pathname: '/gaza-war/events/2026-12-19-x/', basePath: '/', localizedSlugs: SLUGS, fallbackPath: '/gaza-war/' });
    expect(links.find((l) => l.current)?.href).toBe('/gaza-war/events/2026-12-19-x/');
    expect(links.find((l) => l.locale === 'es')?.href).toBe('/es/gaza-war/#only-in-english');
  });

  it('an event with a page in Spanish links it, and the topic in the languages it is not in', () => {
    const spanishEvents = new Set(['/gaza-war/events/2026-12-19-x/']);
    const opts = { basePath: '/', localizedSlugs: SLUGS, spanishEvents, fallbackPath: '/gaza-war/' };
    const from = (pathname: string) => languageLinks({ ...opts, pathname }).map((l) => [l.locale, l.href, l.current]);
    expect(from('/gaza-war/events/2026-12-19-x/')).toEqual([
      ['en', '/gaza-war/events/2026-12-19-x/', true], ['es', '/es/gaza-war/events/2026-12-19-x/', false], ['fr', '/fr/gaza-war/#only-in-english', false], ['pt', '/pt/gaza-war/#only-in-english', false],
    ]);
    expect(from('/es/gaza-war/events/2026-12-19-x/')).toEqual([
      ['en', '/gaza-war/events/2026-12-19-x/', false], ['es', '/es/gaza-war/events/2026-12-19-x/', true], ['fr', '/fr/gaza-war/#only-in-english', false], ['pt', '/pt/gaza-war/#only-in-english', false],
    ]);
  });

  it('an entity page has English and Spanish', () => {
    const links = languageLinks({ pathname: '/es/entity/Q794/', basePath: '/', localizedSlugs: SLUGS });
    expect(links.map((l) => l.href)).toEqual(['/entity/Q794/', '/es/entity/Q794/']);
  });

  it('nothing to switch to on a single-language page without a fallback', () => {
    expect(languageLinks({ pathname: '/briefing/2026-12-01/', basePath: '/', localizedSlugs: SLUGS })).toEqual([]);
  });

  it('keeps the base path', () => {
    const links = languageLinks({ pathname: '/wb/fr/iran-conflict/', basePath: '/wb/', localizedSlugs: SLUGS });
    expect(links[0].href).toBe('/wb/iran-conflict/');
    expect(links[2]).toMatchObject({ href: '/wb/fr/iran-conflict/', current: true });
  });
});
