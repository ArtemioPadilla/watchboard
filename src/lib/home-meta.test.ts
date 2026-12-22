import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { homeMeta } from './home-meta';
import { SUPPORTED_LOCALES, t } from '../i18n/translations';

/**
 * D-01 / decision D7: the homepage says "verifiable context after the alert"
 * in every locale, states that summaries are AI-written from cited sources,
 * and no longer competes on speed ("real-time", "AI-sourced intelligence").
 */
const AI_FROM_CITED_SOURCES: Record<string, RegExp> = {
  en: /AI-written summaries from cited sources/,
  es: /escritos con IA a partir de fuentes citadas/,
  fr: /rédigés par IA à partir de sources citées/,
  pt: /escritos por IA a partir de fontes citadas/,
};

const VERIFIABLE: Record<string, RegExp> = {
  en: /verifiable context after the alert/i,
  es: /contexto verificable después de la alerta/i,
  fr: /contexte vérifiable après l’alerte/i,
  pt: /contexto verificável depois do alerta/i,
};

// Speed and hype claims the positioning drops.
const BANNED = /real[- ]time|tiempo real|temps réel|tempo real|AI-sourced|AI-powered|fastest|más rápido|intelligence dashboard|panel de inteligencia/i;

describe('homeMeta', () => {
  for (const locale of SUPPORTED_LOCALES) {
    it(`${locale}: positioning, AI label and tracker count`, () => {
      const m = homeMeta(locale, 134);
      expect(m.title).toMatch(/^Watchboard — /);
      expect(m.title).toMatch(VERIFIABLE[locale]);
      expect(m.description).toMatch(VERIFIABLE[locale]);
      expect(m.description).toContain('134');
      expect(m.jsonLdDescription).toContain('134');
      expect(m.description).toMatch(AI_FROM_CITED_SOURCES[locale]);
      for (const text of [m.title, m.description, m.jsonLdDescription]) {
        expect(text).not.toMatch(BANNED);
        expect(text).not.toMatch(/\{\w+\}/);
      }
    });

    it(`${locale}: the visible hero and the page heading carry the same positioning`, () => {
      expect(t('cc.h1', locale)).toMatch(VERIFIABLE[locale]);
      expect(t('tour.intro.title', locale)).toMatch(VERIFIABLE[locale]);
      expect(t('tour.intro.body', locale)).not.toMatch(/50\+|más de 50/);
      expect(t('tour.mobile.welcome.body', locale)).toMatch(VERIFIABLE[locale]);
    });
  }

  it('is translated, not English everywhere', () => {
    const titles = new Set(SUPPORTED_LOCALES.map((l) => homeMeta(l, 1).title));
    expect(titles.size).toBe(SUPPORTED_LOCALES.length);
  });

  it('the four home pages are one component, and it takes its texts from homeMeta', () => {
    for (const [locale, rel] of [['en', ''], ['es', 'es/'], ['fr', 'fr/'], ['pt', 'pt/']] as const) {
      expect(readFileSync(join(process.cwd(), 'src/pages', rel, 'index.astro'), 'utf8'), rel).toContain(`<HomePage locale="${locale}" />`);
    }
    const page = readFileSync(join(process.cwd(), 'src/components/static/HomePage.astro'), 'utf8');
    expect(page).toContain('homeMeta(locale, payload.trackerCount)');
    expect(page).toContain('title={home.title} description={home.description}');
    expect(page).toContain('"description": home.jsonLdDescription');
  });
});
