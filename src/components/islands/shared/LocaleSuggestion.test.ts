import { describe, it, expect } from 'vitest';
import { suggestionFor } from './LocaleSuggestion';

// Review 2026-12, T-05 (T7): the browser language suggests, it never switches.
describe('suggestionFor', () => {
  it('offers Spanish on / to a Spanish reader', () => {
    expect(suggestionFor('en', 'es', false)).toBe('es');
  });

  it('offers nothing when the languages already match', () => {
    expect(suggestionFor('en', 'en', false)).toBeNull();
  });

  it('never second-guesses a localized URL', () => {
    expect(suggestionFor('es', 'en', false)).toBeNull();
    expect(suggestionFor('fr', 'es', false)).toBeNull();
  });

  it('stays dismissed', () => {
    expect(suggestionFor('en', 'pt', true)).toBeNull();
  });
});
