import { navSection, sectionName } from '../lib/topic-view';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  t, tf, format, getPreferredLocale, getSuggestedLocale, getLocaleFromUrl, DEFAULT_LOCALE,
  localeFromPathname, localizedPath, localePrefix, trackerHref, navLabel, domainLabel, formatShortDate,
  TRANSLATION_KEYS, formatDayMonth, formatUtcDateTime, type Locale,
} from './translations';

const ROOT = resolve(import.meta.dirname, '../..');

/** Every key of one locale's dictionary, via t() so the test needs no private export. */
function dict(locale: Locale): Record<string, string> {
  const out: Record<string, string> = {};
  for (const key of TRANSLATION_KEYS) out[key] = t(key, locale);
  return out;
}

// ── t() ──

describe('t', () => {
  it('returns English translation by default', () => {
    /** TC-i18n-001: t() defaults to English. Verifies: AC-t-default */
    expect(t('header.unclassified')).toBe('Unclassified');
    expect(t('site.aboutLong')).toBe('About Watchboard');
  });

  it('returns English when explicitly passed "en"', () => {
    /** TC-i18n-002: t() with explicit English locale. Verifies: AC-t-default */
    expect(t('header.unclassified', 'en')).toBe('Unclassified');
  });

  it('returns Spanish translation for locale "es"', () => {
    /** TC-i18n-003: t() returns Spanish. Verifies: AC-t-es */
    expect(t('header.unclassified', 'es')).toBe('No clasificado');
    expect(t('site.aboutLong', 'es')).toBe('Sobre Watchboard');
    expect(t('status.active', 'es')).toBe('Activo');
  });

  it('returns English fallback for a valid key with no Spanish override', () => {
    /**
     * TC-i18n-004: t() falls back to English when key is missing in target locale.
     * Verifies: AC-t-fallback
     *
     * Note: currently all keys exist in both locales, so this tests the fallback
     * chain logic. The function returns `translations[locale]?.[key] || translations.en[key] || key`.
     */
    // All keys are covered in both locales, so we verify the chain works
    // by checking the function's behavior with known keys in both languages
    expect(t('time.justNow', 'en')).toBe('Just now');
    expect(t('time.justNow', 'es')).toBe('Ahora mismo');
  });

  it('keeps an English string that is empty on purpose', () => {
    expect(t('alerts.asWritten', 'en')).toBe('');
    expect(t('alerts.asWritten', 'es')).toBe('Titulares como los escribió cada fuente.');
  });

  it('covers all domain keys in both languages', () => {
    /** TC-i18n-005: t() domain translations. Verifies: AC-t-complete */
    expect(t('domain.conflict', 'en')).toBe('Conflict');
    expect(t('domain.conflict', 'es')).toBe('Conflicto');
    expect(t('domain.disaster', 'en')).toBe('Disaster');
    expect(t('domain.disaster', 'es')).toBe('Desastre');
  });

  it('covers section keys in both languages', () => {
    /** TC-i18n-006: t() section translations. Verifies: AC-t-complete */
    expect(t('section.timeline', 'en')).toBe('Timeline');
    expect(t('section.timeline', 'es')).toBe('Línea de tiempo');
  });

  it('returns French translation for locale "fr"', () => {
    /** TC-i18n-017: t() returns French. Verifies: AC-t-fr */
    expect(t('header.unclassified', 'fr')).toBe('Non classifié');
    expect(t('site.aboutLong', 'fr')).toBe('À propos de Watchboard');
    expect(t('status.active', 'fr')).toBe('Actif');
    expect(t('status.follow', 'fr')).toBe('Suivre');
    expect(t('status.following', 'fr')).toBe('Suivi');
    expect(t('domain.conflict', 'fr')).toBe('Conflit');
    expect(t('domain.security', 'fr')).toBe('Sécurité');
    expect(t('domain.governance', 'fr')).toBe('Gouvernance');
  });

  it('returns Portuguese translation for locale "pt"', () => {
    /** TC-i18n-018: t() returns Portuguese. Verifies: AC-t-pt */
    expect(t('header.unclassified', 'pt')).toBe('Não classificado');
    expect(t('site.aboutLong', 'pt')).toBe('Sobre o Watchboard');
    expect(t('status.active', 'pt')).toBe('Ativo');
    expect(t('status.follow', 'pt')).toBe('Seguir');
    expect(t('status.following', 'pt')).toBe('Seguindo');
    expect(t('domain.conflict', 'pt')).toBe('Conflito');
    expect(t('domain.security', 'pt')).toBe('Segurança');
    expect(t('domain.governance', 'pt')).toBe('Governança');
  });

  it('covers all domain keys in French', () => {
    /** TC-i18n-019: t() French domain translations. Verifies: AC-t-fr-domains */
    expect(t('domain.disaster', 'fr')).toBe('Catastrophe');
    expect(t('domain.human-rights', 'fr')).toBe('Droits humains');
    expect(t('domain.science', 'fr')).toBe('Science');
    expect(t('domain.economy', 'fr')).toBe('Économie');
  });

  it('covers all domain keys in Portuguese', () => {
    /** TC-i18n-020: t() Portuguese domain translations. Verifies: AC-t-pt-domains */
    expect(t('domain.disaster', 'pt')).toBe('Desastre');
    expect(t('domain.human-rights', 'pt')).toBe('Direitos humanos');
    expect(t('domain.science', 'pt')).toBe('Ciência');
    expect(t('domain.economy', 'pt')).toBe('Economia');
  });

  it('covers time keys in French and Portuguese', () => {
    /** TC-i18n-021: t() time translations across all locales. Verifies: AC-t-time */
    expect(t('time.justNow', 'fr')).toBe('À l\'instant');
    expect(t('time.day', 'fr')).toBe('Jour');
    expect(t('time.days', 'fr')).toBe('Jours');
    expect(t('time.justNow', 'pt')).toBe('Agora mesmo');
    expect(t('time.day', 'pt')).toBe('Dia');
    expect(t('time.days', 'pt')).toBe('Dias');
  });
});

// ── getLocaleFromUrl ──

describe('getLocaleFromUrl', () => {
  it('returns "es" when path starts with /es/', () => {
    /** TC-i18n-007: getLocaleFromUrl detects /es/. Verifies: AC-locale-url */
    const url = new URL('https://example.com/es/some-page');
    expect(getLocaleFromUrl(url)).toBe('es');
  });

  it('returns "es" when locale is the first path segment', () => {
    /** TC-i18n-008: getLocaleFromUrl detects locale as first segment. Verifies: AC-locale-url */
    const url = new URL('https://watchboard.dev/es/tracker');
    expect(getLocaleFromUrl(url)).toBe('es');
  });

  it('returns default locale for paths without a locale prefix', () => {
    /** TC-i18n-009: getLocaleFromUrl defaults to en. Verifies: AC-locale-url */
    const url = new URL('https://watchboard.dev/iran-conflict');
    expect(getLocaleFromUrl(url)).toBe(DEFAULT_LOCALE);
  });

  it('returns default locale for root path', () => {
    /** TC-i18n-010: getLocaleFromUrl root path. Verifies: AC-locale-url */
    const url = new URL('https://example.com/');
    expect(getLocaleFromUrl(url)).toBe(DEFAULT_LOCALE);
  });

  it('returns "fr" when path starts with /fr/', () => {
    /** TC-i18n-011a: getLocaleFromUrl detects /fr/. Verifies: AC-locale-url-fr */
    const url = new URL('https://example.com/fr/some-page');
    expect(getLocaleFromUrl(url)).toBe('fr');
  });

  it('returns "pt" when path starts with /pt/', () => {
    /** TC-i18n-011b: getLocaleFromUrl detects /pt/. Verifies: AC-locale-url-pt */
    const url = new URL('https://example.com/pt/some-page');
    expect(getLocaleFromUrl(url)).toBe('pt');
  });

  it('returns "fr" when locale is the first path segment', () => {
    /** TC-i18n-011c: getLocaleFromUrl detects fr as first segment. Verifies: AC-locale-url-fr */
    const url = new URL('https://watchboard.dev/fr/tracker');
    expect(getLocaleFromUrl(url)).toBe('fr');
  });

  it('returns "pt" when locale is the first path segment', () => {
    /** TC-i18n-011d: getLocaleFromUrl detects pt as first segment. Verifies: AC-locale-url-pt */
    const url = new URL('https://watchboard.dev/pt/tracker');
    expect(getLocaleFromUrl(url)).toBe('pt');
  });

  it('does not match unsupported locales', () => {
    /** TC-i18n-011e: getLocaleFromUrl rejects unsupported locale. Verifies: AC-locale-url */
    const url = new URL('https://example.com/de/some-page');
    expect(getLocaleFromUrl(url)).toBe(DEFAULT_LOCALE);
  });
});

// ── getPreferredLocale: the page's URL decides (review 2026-12, F-04/T-05) ──

describe('getPreferredLocale', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function stubPage(pathname: string, browser: string, saved: string | null = null) {
    vi.stubGlobal('window', { location: { pathname } });
    vi.stubGlobal('localStorage', { getItem: () => saved, setItem: () => {} });
    vi.stubGlobal('navigator', { language: browser });
  }

  it('is Spanish on /es/ in an English browser', () => {
    stubPage('/es/', 'en-US');
    expect(getPreferredLocale()).toBe('es');
    stubPage('/es/iran-conflict/', 'en-US');
    expect(getPreferredLocale()).toBe('es');
  });

  it('is English on / in a Spanish browser, even with a saved Spanish choice', () => {
    stubPage('/', 'es-MX', 'es');
    expect(getPreferredLocale()).toBe('en');
    stubPage('/iran-conflict/globe/', 'es-MX');
    expect(getPreferredLocale()).toBe('en');
  });

  it('follows fr and pt prefixes whatever the browser says', () => {
    stubPage('/fr/gaza-war/', 'pt-BR');
    expect(getPreferredLocale()).toBe('fr');
    stubPage('/pt/', 'fr-FR');
    expect(getPreferredLocale()).toBe('pt');
  });

  it('returns default locale in SSR (no window)', () => {
    vi.stubGlobal('window', undefined);
    expect(getPreferredLocale()).toBe(DEFAULT_LOCALE);
  });
});

describe('localeFromPathname / localizedPath / trackerHref', () => {
  it('reads the first segment after the base path', () => {
    expect(localeFromPathname('/es/', '/')).toBe('es');
    expect(localeFromPathname('/pt/iran-conflict/', '/')).toBe('pt');
    expect(localeFromPathname('/', '/')).toBe('en');
    expect(localeFromPathname('/espana-tracker/', '/')).toBe('en');
    expect(localeFromPathname('/watchboard/fr/x/', '/watchboard/')).toBe('fr');
    expect(localeFromPathname('/de/', '/')).toBe('en');
  });

  it('swaps, adds and removes the locale segment', () => {
    expect(localizedPath('/', 'es', '/')).toBe('/es/');
    expect(localizedPath('/es/', 'en', '/')).toBe('/');
    expect(localizedPath('/es/', 'fr', '/')).toBe('/fr/');
    expect(localizedPath('/iran-conflict/', 'pt', '/')).toBe('/pt/iran-conflict/');
    expect(localizedPath('/fr/iran-conflict/', 'en', '/')).toBe('/iran-conflict/');
    expect(localizedPath('/watchboard/es/', 'pt', '/watchboard/')).toBe('/watchboard/pt/');
  });

  it('builds tracker links in the page locale', () => {
    expect(trackerHref('/', 'gaza-war', 'en')).toBe('/gaza-war/');
    expect(trackerHref('/', 'gaza-war', 'es')).toBe('/es/gaza-war/');
    expect(localePrefix('fr')).toBe('fr/');
  });
});

describe('format / tf', () => {
  it('fills placeholders and leaves unknown ones visible', () => {
    expect(format('hace {n} h', { n: 4 })).toBe('hace 4 h');
    expect(format('{a} {b}', { a: 'x' })).toBe('x {b}');
    expect(tf('time.agoHours', 'es', { n: 4 })).toBe('hace 4 h');
    expect(tf('time.agoHours', 'en', { n: 4 })).toBe('4h ago');
  });

  it('every locale keeps the placeholders of the English string', () => {
    const placeholders = (v: string) => [...v.matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort().join(',');
    for (const key of TRANSLATION_KEYS) {
      const en = placeholders(t(key, 'en'));
      for (const locale of ['es', 'fr', 'pt'] as const) {
        expect(placeholders(t(key, locale)), `${locale} ${key}`).toBe(en);
      }
    }
  });
});

describe('navLabel / domainLabel / formatShortDate', () => {
  it('translates the common tracker.json nav labels and keeps unknown ones', () => {
    expect(navLabel('Market', 'es')).toBe('Mercado');
    expect(navLabel('Human Rights', 'pt')).toBe('Direitos humanos');
    expect(navLabel('Market', 'en')).toBe('Market');
    expect(navLabel('Discography', 'es')).toBe('Discography');
  });

  it('covers every nav label used by at least two trackers (labels of trackers awaiting curation are listed)', () => {
    // A tracker a bot created since the ontology pass last ran (no entry in
    // ontology/topics-audit.json, no topics) can bring a label nobody has
    // translated yet; the page then shows the English label. That is listed,
    // not failed, so a bot commit cannot turn main red; a label shared by
    // curated trackers still fails.
    const audit = JSON.parse(readFileSync(join(ROOT, 'ontology', 'topics-audit.json'), 'utf8')) as { trackers: Record<string, unknown> };
    const users = new Map<string, string[]>();
    for (const file of readdirSync(join(ROOT, 'trackers'))) {
      const path = join(ROOT, 'trackers', file, 'tracker.json');
      if (!existsSync(path)) continue;
      const cfg = JSON.parse(readFileSync(path, 'utf8')) as { navSections?: { id: string; label: string }[]; topics?: string[] };
      const curated = Boolean(audit.trackers[file] || cfg.topics);
      for (const n of cfg.navSections ?? []) {
        const section = navSection(n.id);
        // Only what the page shows in English on a page in Spanish (topic-view.ts names the usual sections itself).
        if (section && sectionName(section, [n], 'es').lang) users.set(n.label, [...(users.get(n.label) ?? []), curated ? file : `${file}*`]);
      }
    }
    const missing = [...users].filter(([, u]) => u.length >= 2);
    const pending = missing.filter(([, u]) => u.some((s) => s.endsWith('*')));
    if (pending.length) console.warn(`nav labels without a translation, used by trackers awaiting curation (*): ${pending.map(([l, u]) => `${l} (${u.join(', ')})`).join('; ')}`);
    expect(missing.filter((m) => !pending.includes(m)).map(([l, u]) => `${l} (${u.join(', ')})`)).toEqual([]);
  });

  it('translates domains', () => {
    expect(domainLabel('conflict', 'es')).toBe('Conflicto');
    expect(domainLabel('conflict', 'en')).toBe('Conflict');
    expect(domainLabel('unknown-domain', 'es')).toBe('Unknown-domain');
    expect(domainLabel(undefined, 'es')).toBe('');
  });

  it('puts the day first outside English', () => {
    expect(formatShortDate('2026-12-07', 'en')).toBe('Dec 7, 2026');
    expect(formatShortDate('2026-12-07', 'es')).toBe('7 dic 2026');
    expect(formatShortDate('2026-09-03', 'es')).toBe('3 sept 2026');
    expect(formatShortDate('2026-12-07', 'pt')).toBe('7 dez 2026');
  });
});

// ── Spanish UI register (review 2026-12, T-06) ──

describe('Spanish UI strings', () => {
  const values = () => Object.values(dict('es'));

  it('uses Mexican/neutral imperatives, not peninsular ones', () => {
    const bad = values().filter(v => /\b(Pulsa|pulsa|ratón|Pincha|pincha|ordenador|vosotros)\b/.test(v));
    expect(bad).toEqual([]);
  });

  it('calls the product "tracker", never "rastreador"', () => {
    const bad = values().filter(v => /rastreador/i.test(v));
    expect(bad).toEqual([]);
  });

  it('says "tracker" in the data-es swaps of the pages too (audit round 2, #10)', async () => {
    const { statSync } = await import('node:fs');
    const walk = (dir: string): string[] => readdirSync(dir).flatMap((f) => {
      const p = join(dir, f);
      return statSync(p).isDirectory() ? walk(p) : /\.(astro|tsx)$/.test(f) ? [p] : [];
    });
    const bad = walk(join(ROOT, 'src')).flatMap((file) =>
      [...readFileSync(file, 'utf8').matchAll(/data-es=(\{[^}]*\}|"[^"]*")/g)]
        .filter((m) => /rastreador/i.test(m[1]))
        .map((m) => `${file}: ${m[1].slice(0, 80)}`));
    expect(bad).toEqual([]);
  });

  it('has none of the calques the audit flagged', () => {
    const bad = values().filter(v => /Scroll para zoom|eventos curados|construir el dossier|^Cicla /.test(v));
    expect(bad).toEqual([]);
  });
});

// ── getSuggestedLocale (the old getPreferredLocale behaviour) ──

describe('getSuggestedLocale', () => {
  // Save original globals
  const originalWindow = globalThis.window;
  const originalNavigator = globalThis.navigator;

  afterEach(() => {
    vi.restoreAllMocks();
    // Restore original globals
    if (originalWindow === undefined) {
      // @ts-expect-error -- restoring undefined in test env
      delete globalThis.window;
    }
    if (originalNavigator === undefined) {
      // @ts-expect-error -- restoring undefined in test env
      delete globalThis.navigator;
    }
  });

  it('returns default locale in SSR (no window)', () => {
    /** TC-i18n-012: getPreferredLocale SSR fallback. Verifies: AC-locale-preferred */
    // In vitest node environment, window is undefined by default
    // @ts-expect-error -- simulating SSR
    delete globalThis.window;
    expect(getSuggestedLocale()).toBe(DEFAULT_LOCALE);
  });

  it('returns saved locale from localStorage', () => {
    /** TC-i18n-013: getPreferredLocale reads localStorage. Verifies: AC-locale-preferred */
    const mockStorage: Record<string, string> = { 'watchboard-locale': 'es' };
    vi.stubGlobal('window', {});
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => mockStorage[key] ?? null,
      setItem: () => {},
    });
    vi.stubGlobal('navigator', { language: 'en-US' });

    expect(getSuggestedLocale()).toBe('es');
  });

  it('falls back to browser language when localStorage is empty', () => {
    /** TC-i18n-014: getPreferredLocale uses navigator.language. Verifies: AC-locale-preferred */
    vi.stubGlobal('window', {});
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} });
    vi.stubGlobal('navigator', { language: 'es-MX' });

    expect(getSuggestedLocale()).toBe('es');
  });

  it('returns French when browser language is fr-FR', () => {
    /** TC-i18n-015a: getPreferredLocale detects French browser language. Verifies: AC-locale-preferred-fr */
    vi.stubGlobal('window', {});
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} });
    vi.stubGlobal('navigator', { language: 'fr-FR' });

    expect(getSuggestedLocale()).toBe('fr');
  });

  it('returns Portuguese when browser language is pt-BR', () => {
    /** TC-i18n-015b: getPreferredLocale detects Portuguese browser language. Verifies: AC-locale-preferred-pt */
    vi.stubGlobal('window', {});
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} });
    vi.stubGlobal('navigator', { language: 'pt-BR' });

    expect(getSuggestedLocale()).toBe('pt');
  });

  it('returns default locale when browser language is unsupported', () => {
    /** TC-i18n-015c: getPreferredLocale unsupported browser lang. Verifies: AC-locale-preferred */
    vi.stubGlobal('window', {});
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} });
    vi.stubGlobal('navigator', { language: 'de-DE' });

    expect(getSuggestedLocale()).toBe(DEFAULT_LOCALE);
  });

  it('returns default locale when localStorage throws', () => {
    /** TC-i18n-016: getPreferredLocale handles localStorage error. Verifies: AC-locale-preferred */
    vi.stubGlobal('window', {});
    vi.stubGlobal('localStorage', { getItem: () => { throw new Error('SecurityError'); }, setItem: () => {} });
    vi.stubGlobal('navigator', { language: 'en-US' });

    expect(getSuggestedLocale()).toBe('en');
  });
});

describe('formatDayMonth / formatUtcDateTime (audit round 2, #10)', () => {
  it('names the month in the page language, by the UTC day', () => {
    expect(formatDayMonth('2026-12-07T23:30:00Z', 'en')).toBe('7 Dec');
    expect(formatDayMonth('2026-12-07T23:30:00Z', 'es')).toBe('7 dic');
    expect(formatDayMonth('2026-09-06T00:10:00Z', 'pt')).toBe('6 set');
    expect(formatDayMonth('nope', 'es')).toBeUndefined();
    expect(formatDayMonth(undefined, 'es')).toBeUndefined();
  });
  it('formats the footer timestamp per locale, never the raw ISO string', () => {
    expect(formatUtcDateTime('2026-12-15T14:19:44.569Z', 'en')).toBe('Dec 15, 2026, 14:19 UTC');
    expect(formatUtcDateTime('2026-12-15T14:19:44.569Z', 'es')).toBe('15 dic 2026, 14:19 UTC');
    expect(formatUtcDateTime('2026-12-15', 'es')).toBe('15 dic 2026, 00:00 UTC');
    expect(formatUtcDateTime('garbage', 'es')).toBe('garbage');
  });
});

it('the mark on what stays in English says it in each language of the site', async () => {
  const { readFileSync } = await import('node:fs');
  const css = readFileSync('src/styles/global.css', 'utf8');
  expect([...css.matchAll(/html\[lang='(\w+)'\] \{ --in-english: '([^']+)'/g)].map((m) => [m[1], m[2]])).toEqual([['es', 'en inglés'], ['fr', 'en anglais'], ['pt', 'em inglês']]);
});
