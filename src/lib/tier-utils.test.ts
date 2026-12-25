import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { TIER_WORD_ES } from '../../scripts/lib/spanish-channels';
import { tierLabelFull, tierLevel, tierName } from './tier-utils';

describe('how a source tier is written', () => {
  it('has one name per tier in each language', () => {
    expect([1, 2, 3, 4].map((n) => tierName(n, 'es'))).toEqual(['oficial', 'medio importante', 'otro medio o institución', 'sin verificar']);
    expect([1, 2, 3, 4].map((n) => tierLevel(n, 'es'))).toEqual(['nivel 1', 'nivel 2', 'nivel 3', 'nivel 4']);
    expect(tierLabelFull(2, 'en')).toBe('Tier 2 — major outlet');
    expect(tierLabelFull('all', 'es')).toBe('Todos los niveles');
    expect(tierLevel('all', 'fr')).toBe('tous les niveaux');
  });

  it('is what the Spanish channels say too', () => {
    for (const n of [1, 2, 3, 4]) expect(TIER_WORD_ES[n]).toBe(tierName(n, 'es'));
  });

  // It was drawn five ways: "T2" in a square, "(nivel 2)", "· T2", two pills.
  it('is drawn by TierPill alone', () => {
    const { stdout } = spawnSync('grep', ['-rnE', '>T\\{|T\\$\\{|gx-tier|tier\\} ?\\{|· T\\{|; T\\{|tier-badge|"T[1-4]"', 'src/components', 'src/pages', '--include=*.astro', '--include=*.tsx'], { encoding: 'utf8' });
    expect(stdout).toBe('');
  });
});
