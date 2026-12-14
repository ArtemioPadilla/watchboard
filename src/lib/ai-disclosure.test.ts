import { describe, it, expect } from 'vitest';
import {
  addLabelParagraph,
  apiDisclaimer,
  correctionsPath,
  disclosureLabel,
  disclosureLine,
  hasDisclosure,
  methodologyPath,
  methodologyUrl,
  shortDisclosureLine,
  stripDisclosure,
  withDisclosure,
} from './ai-disclosure';

describe('the AI label wording (D4(a))', () => {
  it('is the decided sentence in English and Spanish', () => {
    expect(disclosureLabel('ai', 'es')).toBe('Resumen generado con IA a partir de fuentes citadas');
    expect(disclosureLabel('ai', 'en')).toBe('AI-generated summary from cited sources');
    expect(disclosureLine({ locale: 'es' })).toBe(
      'Resumen generado con IA a partir de fuentes citadas · Metodología: https://watchboard.dev/es/methodology/',
    );
  });

  it('labels the light scan as automated and unverified, never as AI', () => {
    const line = disclosureLine({ kind: 'automated' });
    expect(line).toMatch(/^Automated, unverified/);
    expect(line).toMatch(/no AI/);
    expect(line).not.toMatch(/AI-generated/);
  });

  it('falls back to English for unknown locales and to the English page for fr/pt', () => {
    expect(disclosureLabel('ai', 'de')).toBe(disclosureLabel('ai', 'en'));
    expect(methodologyPath('fr')).toBe('/methodology/');
    expect(methodologyPath('es', '/watchboard')).toBe('/watchboard/es/methodology/');
    expect(correctionsPath('es')).toBe('/es/corrections/');
    expect(methodologyUrl('pt')).toBe('https://watchboard.dev/methodology/');
  });

  it('renders an HTML line with an escaped methodology link', () => {
    expect(disclosureLine({ format: 'html' })).toBe(
      '<i>AI-generated summary from cited sources · <a href="https://watchboard.dev/methodology/">Methodology</a></i>',
    );
  });

  it('has a short form for length-limited posts that still points at the methodology', () => {
    expect(shortDisclosureLine()).toBe('AI-generated summary · watchboard.dev/methodology');
    expect(shortDisclosureLine({ locale: 'es' })).toBe('Resumen generado con IA · watchboard.dev/es/methodology');
  });
});

describe('appending the label', () => {
  it('adds the line as its own paragraph, once', () => {
    const once = withDisclosure('Strikes resumed overnight.');
    expect(once).toBe(`Strikes resumed overnight.\n\n— ${disclosureLine()}`);
    expect(withDisclosure(once)).toBe(once);
    expect(hasDisclosure(once)).toBe(true);
    expect(hasDisclosure('Strikes resumed overnight.')).toBe(false);
  });

  it('puts the line before a trailing hashtag paragraph', () => {
    const out = addLabelParagraph('Brief\n\n• A: x\n\n🔗 watchboard.dev\n\n#Iran #Watchboard', 'LABEL AI-generated summary from cited sources');
    expect(out.split('\n\n').slice(-2)).toEqual(['LABEL AI-generated summary from cited sources', '#Iran #Watchboard']);
    expect(addLabelParagraph('No tags here', 'L')).toBe('No tags here\n\nL');
  });

  it('strips label paragraphs for re-labelling', () => {
    expect(stripDisclosure(withDisclosure('Body'))).toBe('Body');
  });
});

describe('API disclaimer', () => {
  it('names the generator and links methodology and corrections', () => {
    expect(apiDisclaimer()).toEqual({
      generatedBy: 'ai',
      label: 'AI-generated summary from cited sources',
      methodology: 'https://watchboard.dev/methodology/',
      corrections: 'https://watchboard.dev/corrections/',
      license:
        'Data and text © Watchboard, all rights reserved (code: MIT). Embedding the /embed/ cards unmodified, and short quotes, ' +
        'with attribution and a link are free; republishing, datasets, AI training, commercial or other reuse of the data or text ' +
        'needs permission: https://github.com/ArtemioPadilla/watchboard/blob/main/LICENSE-DATA.md',
    });
  });
});
