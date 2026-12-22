import { describe, expect, it } from 'vitest';
import { emptyMemory, eventFromMemory, lookup, sha256, type Memory } from './translation-memory';

const memory = (pairs: Record<string, string>): Memory => ({
  ...emptyMemory('es'), entries: Object.fromEntries(Object.entries(pairs).map(([en, t]) => [sha256(en), { t, d: '2026-12-22' }])),
});

describe('translation memory', () => {
  it('answers with the accepted translation, and with the string itself when there is nothing to translate', () => {
    const m = memory({ 'A ceasefire holds': 'El alto el fuego se mantiene' });
    expect(lookup(m, 'A ceasefire holds')).toBe('El alto el fuego se mantiene');
    expect(lookup(m, '1,200')).toBe('1,200');
    expect(lookup(m, 'A ceasefire held')).toBeUndefined();
  });

  it('gives an event in Spanish only when all of its text is there', () => {
    const ev = { id: 'a', title: 'A ceasefire holds', detail: 'Both sides said so.', tier: 1 };
    const both = { 'A ceasefire holds': 'El alto el fuego se mantiene', 'Both sides said so.': 'Ambas partes lo dijeron.' };
    expect(eventFromMemory(memory(both), ev)).toEqual({ id: 'a', title: 'El alto el fuego se mantiene', detail: 'Ambas partes lo dijeron.', tier: 1 });
    expect(eventFromMemory(memory({ 'A ceasefire holds': 'x' }), ev)).toBeNull();
    // A line added later waits for its translation, and the event with it.
    expect(eventFromMemory(memory(both), { ...ev, whyItMatters: 'It is the first in a year.' })).toBeNull();
    expect(eventFromMemory(memory({ ...both, 'It is the first in a year.': 'Es el primero en un año.' }), { ...ev, whyItMatters: 'It is the first in a year.' }))
      .toMatchObject({ whyItMatters: 'Es el primero en un año.' });
  });
});
