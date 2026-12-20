import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { translationRules } from '../../scripts/translate/prompt';
import { DEFAULT_BATCHES, DEFAULT_MAX_CHARS, DEFAULT_PER_BATCH } from '../../scripts/translate/cli';

// Review 2026-12, T-04 (audit accesibilidad-traducciones.md, T6): the
// translation prompt told every locale to "use professional Latin American
// Spanish", said nothing about Title Case, datelines or number formats, and
// had no glossary — so es/pt headlines came back in Title Case, datelines in
// English ("DAY 4214 — APRIL 2026"), fr KPI text with "14 million+", and
// "desaparecidos forzosamente" / "oficiais" for police.
//
// Since the string-table run the rules live in scripts/translate/prompt.ts
// and reach every agent session as the `rules` step output; the sessions
// themselves only say which chunks to read and write.
const ROOT = resolve(import.meta.dirname, '../..');
const yml = readFileSync(join(ROOT, '.github/workflows/translate-data.yml'), 'utf8');
const steps = yml.split(/\n\s+- name: /);
const sessions = steps.filter((s) => s.startsWith('Translate strings (session '));

describe('translation rules', () => {
  it('set the variant per locale instead of Spanish rules for everyone', () => {
    expect(translationRules('es')).toMatch(/- es: Mexican \/ neutral Latin American Spanish/);
    expect(translationRules('pt')).toMatch(/- pt: Brazilian Portuguese/);
    expect(translationRules('fr')).toMatch(/- fr: French as written in France/);
    // Each locale gets its own variant, not the others'.
    expect(translationRules('pt')).not.toMatch(/Latin American Spanish/);
    for (const l of ['es', 'fr', 'pt']) expect(translationRules(l)).not.toMatch(/Use professional Latin American Spanish/);
  });

  it('ask for sentence case, lowercase months and translated datelines', () => {
    for (const l of ['es', 'fr', 'pt']) {
      const r = translationRules(l);
      expect(r).toMatch(/sentence case in es, fr and pt/);
      expect(r).toMatch(/Month and weekday names are lowercase/);
      expect(r).toMatch(/DATELINES \("meta\.json dateline"\) — translate all of it/);
    }
  });

  it('carry the glossary the audit asked for, in the target language', () => {
    expect(translationRules('es')).toContain('desaparición forzada');
    expect(translationRules('es')).toContain('cese al fuego');
    expect(translationRules('es')).toContain('Última hora:');
    expect(translationRules('pt')).toContain('desaparecimento forçado');
    expect(translationRules('pt')).toContain('policiais');
    expect(translationRules('fr')).toContain('cessez-le-feu');
  });

  it('describe the reply the apply step checks: one object, every id', () => {
    const r = translationRules('es');
    expect(r).toMatch(/one JSON object mapping every id of the chunk to its translation/);
    expect(r).toMatch(/HTML tags \(like <br>\), URLs or \{placeholders\}/);
    expect(r).toMatch(/Change the format, never the figure/);
  });
});

describe('translate-data.yml agent sessions', () => {
  it('match the batch count the plan step cuts', () => {
    expect(sessions).toHaveLength(DEFAULT_BATCHES);
    const plan = steps.find((s) => s.startsWith('Plan pending translations'))!;
    expect(plan).toContain(`--max-chars ${DEFAULT_MAX_CHARS} --batches ${DEFAULT_BATCHES} --per-batch ${DEFAULT_PER_BATCH}`);
    expect(plan).toContain('bash scripts/ci/set-output-file.sh rules');
    sessions.forEach((s, i) => {
      expect(s).toContain(`YOUR CHUNKS: \${{ steps.plan.outputs.batch${i + 1} }}`);
      expect(s).toContain('${{ steps.plan.outputs.rules }}');
    });
  });

  it('read chunk files and write reply files only: no shell, no permission bypass', () => {
    for (const s of sessions) {
      // The reply files by an Edit(path) rule; a bare Write reaches the whole runner (round 3, N6).
      expect(s).toContain('--allowedTools "Read,Edit(/.translate/out-*.json)"');
      expect(s).not.toContain('--dangerously-skip-permissions');
      expect(s).toMatch(/Read \.translate\/in-N\.json, then write\s+\.translate\/out-N\.json with ONE Write call/);
    }
  });

  it('start a later session only with quota headroom read from the previous one', () => {
    for (const n of [2, 3]) {
      const s = sessions[n - 1];
      expect(s).toContain(`steps.quota${n - 1}.outputs.proceed == 'true'`);
      const q = steps.find((x) => x.startsWith(`Quota after session ${n - 1}`))!;
      expect(q).toContain(`steps.translate${n - 1}.outputs.execution_file`);
      expect(q).toContain('scripts/metrics/quota.ts headroom');
    }
  });

  it('apply, then validate the written files, then commit the memory with them', () => {
    const idx = (name: string) => steps.findIndex((s) => s.startsWith(name));
    expect(idx('Apply translations and write locale files')).toBeGreaterThan(idx('Translate strings (session 3)'));
    expect(idx('Validate per tracker and record hashes')).toBeGreaterThan(idx('Apply translations and write locale files'));
    expect(steps[idx('Apply translations and write locale files')]).toMatch(/if: \$\{\{ !cancelled\(\)/);
    expect(steps[idx('Validate per tracker and record hashes')]).toContain('--also "$RUNNER_TEMP/translate-written.txt"');
    const push = steps[idx('Commit and push')];
    expect(push).toContain('steps.apply.outputs.memory_added');
    expect(push).toContain('git add -- "$MEMORY"');
    expect(steps[idx('Gate')]).toContain('--memory-added "$MEMORY_ADDED"');
  });
});
