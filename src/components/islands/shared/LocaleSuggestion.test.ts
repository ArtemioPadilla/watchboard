import { describe, it, expect } from 'vitest';
import { suggestionFor } from './LocaleSuggestion';
import { coachText } from '../CommandCenter/CoachMark';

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

describe('coachText', () => {
  it('translates the declared hints and keeps unknown ones in English', () => {
    expect(coachText({ featureKey: 'broadcast-pause', text: 'Hover the ticker or card to pause and explore' }, 'es'))
      .toBe('Pasa el cursor sobre la barra o la tarjeta para pausar y explorar');
    expect(coachText({ featureKey: 'search', text: 'x' }, 'en')).toBe('Press / to search across all trackers');
    expect(coachText({ featureKey: 'not-a-hint', text: 'Fallback text' }, 'es')).toBe('Fallback text');
  });
});
