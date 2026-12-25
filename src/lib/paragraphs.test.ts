import { describe, expect, it } from 'vitest';
import { FOOTER_LIMIT, NOTE_LIMIT, noteProblem, shortNote } from './note-text';
import { paragraphs, plainMarks, wordCount } from './paragraphs';

const sentence = (n: number, start = 'The') => `${start} ${'word '.repeat(n - 2)}end.`;

describe('a detail in paragraphs', () => {
  it('cuts between sentences, near 60 words, and loses none of the text', () => {
    const text = Array.from({ length: 12 }, () => sentence(25)).join(' ');
    const out = paragraphs(text);
    expect(out).toHaveLength(6);
    expect(out.every((p) => wordCount(p) <= 60)).toBe(true);
    expect(out.join(' ')).toBe(text);
  });
  it('a short text is one paragraph, a short tail joins the one before, an empty one is none', () => {
    expect(paragraphs('A ceasefire holds. Talks go on.')).toEqual(['A ceasefire holds. Talks go on.']);
    expect(paragraphs(`${sentence(58)} ${sentence(5)}`)).toHaveLength(1);
    expect(paragraphs('')).toEqual([]);
  });
  it('keeps abbreviations and Spanish openings where they belong', () => {
    const es = `${sentence(40, 'El')} ¿Qué sigue? EE. UU. ${sentence(40, 'no')} «Nadie» ${sentence(30, 'habló')} Él ${sentence(40, 'volvió')}`;
    expect(paragraphs(es).some((p) => /EE\.$|UU\.$/.test(p))).toBe(false);
    expect(paragraphs(es).join(' ')).toBe(es);
    expect(paragraphs(`${sentence(50, 'Diesel')} It fell to Bs. 12.05 a dollar. ${sentence(20)}`).some((p) => p.endsWith('Bs.'))).toBe(false);
  });
  it('a line the writer broke ends a paragraph, and marks nobody renders go', () => {
    expect(paragraphs('**Rates:** they hold.\n- The Fed waits -- for now.')).toEqual(['Rates: they hold.', 'The Fed waits — for now.']);
    expect(plainMarks('a -- b -- c')).toBe('a — b — c');
  });
});

describe('the length of a note', () => {
  it('says what is wrong with one', () => {
    expect(noteProblem(sentence(60), NOTE_LIMIT)).toBeNull();
    expect(noteProblem(sentence(61), NOTE_LIMIT)).toContain('61 words');
    expect(noteProblem('One is here. Two is here. Three is here. Four is here.', NOTE_LIMIT)).toContain('4 sentences');
    expect(noteProblem('Rates **rose**.', NOTE_LIMIT)).toContain('raw marks');
  });
  it('keeps the whole sentences it opens with', () => {
    expect(shortNote(`${sentence(30)} ${sentence(20)} ${sentence(30)}`, FOOTER_LIMIT)).toBe(sentence(30));
    expect(shortNote(sentence(90), NOTE_LIMIT)).toBe('');
  });
});
