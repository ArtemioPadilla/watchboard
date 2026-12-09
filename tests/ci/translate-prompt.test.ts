import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

// Review 2026-12, T-04 (audit accesibilidad-traducciones.md, T6): the
// translation prompt told every locale to "use professional Latin American
// Spanish", said nothing about Title Case, datelines or number formats, and
// had no glossary — so es/pt headlines came back in Title Case, datelines in
// English ("DAY 4214 — APRIL 2026"), fr KPI text with "14 million+", and
// "desaparecidos forzosamente" / "oficiais" for police.
const ROOT = resolve(import.meta.dirname, '../..');
const yml = readFileSync(join(ROOT, '.github/workflows/translate-data.yml'), 'utf8');
// The translator's own claude_args, not the first in the file (the quota
// probe of the extra Spanish run comes earlier).
const start = yml.indexOf('You are the data translator');
const prompt = yml.slice(start, yml.indexOf('claude_args:', start));

describe('translate-data.yml prompt', () => {
  it('sets the variant per locale instead of Spanish rules for everyone', () => {
    expect(prompt).not.toMatch(/^\s*- Use professional Latin American Spanish/m);
    expect(prompt).toMatch(/- es: Mexican \/ neutral Latin American Spanish/);
    expect(prompt).toMatch(/- pt: Brazilian Portuguese/);
  });

  it('asks for sentence case, lowercase months and translated datelines', () => {
    expect(prompt).toMatch(/sentence case in es, fr and pt/);
    expect(prompt).toMatch(/Month and weekday names are lowercase/);
    expect(prompt).toMatch(/- dateline — all of it/);
  });

  it('carries the glossary the audit asked for', () => {
    for (const term of ['desaparición forzada', 'desaparecimento forçado', 'cese al fuego', 'policiais', 'Última hora:']) {
      expect(prompt).toContain(term);
    }
  });

  it('keeps the #404 contract: lastUpdated and non-translatable fields byte-identical', () => {
    expect(prompt).toMatch(/`lastUpdated` in particular must be the English value byte for byte/);
    expect(prompt).toMatch(/KPI `value`\s+field is NOT translatable and must stay byte-identical/);
    expect(prompt).toMatch(/Copy ALL other fields \(id, value, color, source/);
  });
});
