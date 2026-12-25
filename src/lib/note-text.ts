/**
 * note-text.ts — how long the notes a reader opens may be (plan 6.4). Pure.
 *
 * On 2026-12-24 the note under "Killed in Gaza" ran to 1,390 words, a diary
 * the runs had appended to since August, and the line under a page to 2,210.
 * A note says what a figure counts and who disputes it; what happened each day
 * is an event.
 */
import { plainMarks, wordCount } from './paragraphs';
import { splitSentences } from './sentences';

export interface TextLimit { words: number; sentences: number }
export const NOTE_LIMIT: TextLimit = { words: 60, sentences: 3 };
export const FOOTER_LIMIT: TextLimit = { words: 45, sentences: 3 };

/** The notes of each file, all held to NOTE_LIMIT; meta.json's footerNote to FOOTER_LIMIT. */
export const NOTE_FIELDS: Record<string, readonly string[]> = {
  'kpis.json': ['contestNote', 'deltaNote', 'delta'],
  'econ.json': ['change', 'note', 'contestNote'],
  'casualties.json': ['note'],
  'meta.json': ['footerNote'],
};
export const limitOf = (field: string): TextLimit => (field === 'footerNote' ? FOOTER_LIMIT : NOTE_LIMIT);

/** Why a note cannot be published as it is, or null. */
export function noteProblem(text: string, limit: TextLimit): string | null {
  const words = wordCount(text);
  const sentences = splitSentences(text).length;
  if (words > limit.words) return `${words} words (max ${limit.words})`;
  if (sentences > limit.sentences) return `${sentences} sentences (max ${limit.sentences})`;
  return text === plainMarks(text) ? null : 'raw marks (** or --)';
}

/** The whole sentences a note opens with that fit the limit; '' when the first one alone does not. */
export function shortNote(text: string, limit: TextLimit): string {
  const kept: string[] = [];
  for (const s of splitSentences(plainMarks(text))) {
    if (noteProblem([...kept, s].join(' '), limit)) break;
    kept.push(s);
  }
  return kept.join(' ');
}
