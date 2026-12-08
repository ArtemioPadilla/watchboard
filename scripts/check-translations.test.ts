import { describe, it, expect } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { looksEnglish, proseOf, findUntranslated, scanTrackers, stringsAt, summarize, CHECKED_FIELDS } from './check-translations';

// Real strings from the 2026-12 audit (accesibilidad-traducciones.md §B.2).
describe('looksEnglish', () => {
  it('flags English left in a translation', () => {
    expect(looksEnglish('Day 45: UK Splits from US on Hormuz Blockade; Australia Signals Naval Role as Western Allied Rift Deepens', 'es')).toBe(true);
    expect(looksEnglish('UK PM Starmer confirmed Britain will not support the US naval blockade of the Strait of Hormuz, creating a rift', 'es')).toBe(true);
    expect(looksEnglish('Includes direct war costs, reconstruction, long-term veteran care; estimates vary from $1T to $2.3T+', 'pt')).toBe(true);
  });

  it('accepts real translations', () => {
    expect(looksEnglish('Colapsa el alto al fuego de Pascua — Ambos bandos reportan miles de violaciones en la línea del frente', 'es')).toBe(false);
    expect(looksEnglish("Un ancien procureur inculpé de trahison après la publication de l'enquête sur le cartel", 'fr')).toBe(false);
    expect(looksEnglish('Câmara dos Deputados aprova a reforma judicial após uma sessão de 14 horas com a oposição', 'pt')).toBe(false);
  });

  it('ignores lists of names inside a translated sentence', () => {
    const fr = 'Données issues de UNAMA, SIGAR, ACLED, Brown University Costs of War Project, US Department of Defense, Stars and Stripes, Voice of Emirates';
    expect(proseOf(fr).trim()).toBe('Données issues de UNAMA');
    expect(looksEnglish(fr, 'fr')).toBe(false);
  });
});

describe('findUntranslated', () => {
  const english = [{ id: 'a', label: 'US Troops Killed', contestNote: 'Pre-2009 figures not systematically tracked' }, { id: 'b', label: 'Inflation (IPCA)' }];

  it('flags fields copied from the English, but not short labels or name lists', () => {
    const translated = [
      { id: 'a', label: 'US Troops Killed', contestNote: 'Cifras anteriores a 2009 sin registro sistemático' },
      { id: 'b', label: 'Inflation (IPCA)', deltaNote: 'Jinotega, Matagalpa, Estelí, Siuna' },
    ];
    const found = findUntranslated(english, translated, CHECKED_FIELDS['kpis.json'], 'es');
    expect(found.map((f) => `${f.at} ${f.reason}`)).toEqual(['[0].label identical to the English']);
  });

  it('never checks operationName', () => {
    expect(CHECKED_FIELDS['meta.json']).not.toContain('operationName');
    expect(CHECKED_FIELDS['digests.json']).toEqual(['[].title', '[].summary']);
  });

  it('walks nested spec paths', () => {
    const tl = [{ era: 'A', events: [{ title: 'x' }, { title: 'y' }] }];
    expect(stringsAt(tl, '[].events[].title').map((s) => s.at)).toEqual(['[0].events[0].title', '[0].events[1].title']);
  });
});

describe('scanTrackers', () => {
  function fixture() {
    const root = mkdtempSync(join(tmpdir(), 'wb-i18n-'));
    const t = join(root, 'demo');
    mkdirSync(join(t, 'data'), { recursive: true });
    mkdirSync(join(t, 'data-es'), { recursive: true });
    mkdirSync(join(t, 'data-fr'), { recursive: true });
    const meta = { heroHeadline: 'Talks collapse', heroSubtitle: 'Negotiators walked out of the talks after the second day, officials said on Monday.', dateline: 'Geneva', footerNote: 'x', operationName: 'Operation Epic Fury', lastUpdated: '2026-12-01T00:00:00Z' };
    writeFileSync(join(t, 'data', 'meta.json'), JSON.stringify(meta));
    // es: an English copy disguised as a translation
    writeFileSync(join(t, 'data-es', 'meta.json'), JSON.stringify(meta));
    // fr: translated, operation name kept as-is
    writeFileSync(join(t, 'data-fr', 'meta.json'), JSON.stringify({ ...meta, heroHeadline: 'Les pourparlers échouent', heroSubtitle: 'Les négociateurs ont quitté la table après le deuxième jour, selon des responsables.' }));
    return root;
  }

  it('reports the copy and only the copy', () => {
    const findings = scanTrackers(fixture());
    expect(findings.map((f) => `${f.locale}/${f.file}`)).toEqual(['es/meta.json']);
    expect(summarize(findings)[0]).toBe('1 translated file(s) still hold English:');
  });

  it('is clean on the repository after the purge', () => {
    // The check that runs in CI (test.yml). A failure here names the files;
    // `npx tsx scripts/check-translations.ts --purge` removes them.
    const findings = scanTrackers();
    expect(findings.map((f) => `${f.slug}/data-${f.locale}/${f.file}`)).toEqual([]);
  });
});
