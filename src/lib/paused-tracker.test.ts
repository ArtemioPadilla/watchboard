import { describe, it, expect } from 'vitest';
import { pausedSince, pausedNote, PAUSED_STATUS } from './paused-tracker';

describe('paused tracker copy', () => {
  it('is paused only while active and frozen', () => {
    expect(pausedSince({ status: 'active', frozen: { since: '2026-12-15', reason: 'r' } })).toBe('2026-12-15');
    expect(pausedSince({ status: 'active' })).toBeNull();
    expect(pausedSince({ status: 'archived', frozen: { since: '2026-12-15', reason: 'r' } })).toBeNull();
  });

  it('says since when, why and what ends it, whole sentences in every locale', () => {
    expect(pausedNote('2026-12-15', 'en')).toBe(
      'Automatic updates paused since 15 December 2026 because this story went quiet. They resume on their own when new reporting appears.',
    );
    expect(pausedNote('2026-12-15', 'es')).toBe(
      'Actualizaciones automáticas en pausa desde el 15 de diciembre de 2026, porque la historia dejó de tener novedades. Se reanudan solas cuando aparece cobertura nueva.',
    );
    expect(pausedNote('2026-12-15', 'fr')).toContain('15 décembre 2026');
    expect(pausedNote('2026-12-15', 'pt')).toContain('15 de dezembro de 2026');
    for (const l of ['en', 'es', 'fr', 'pt'] as const) {
      expect(pausedNote('2026-12-15', l)).toMatch(/\.$/);
      expect(PAUSED_STATUS[l]).toMatch(/^[A-ZÀ-Ý ]+$/);
    }
  });
});
