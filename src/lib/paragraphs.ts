/**
 * paragraphs.ts — an event's detail in paragraphs a phone can hold (plan 6.4).
 * On 2026-12-24 a third of the 22,157 details were one block of over 120
 * words. Pure; runs in the browser too.
 */
import { splitSentences } from './sentences';

export const wordCount = (s: string): number => s.split(/\s+/).filter(Boolean).length;

/** Markdown and typewriter dashes left in a text nobody renders as markdown. */
export function plainMarks(text: string): string {
  return text.replace(/\*\*/g, '').replace(/(\S) -- (?=\S)/g, '$1 — ');
}

/** Words a paragraph may hold before the next sentence starts another. */
export const PARAGRAPH_WORDS = 60;
/** A last paragraph shorter than this joins the one before it. */
const TAIL_WORDS = 12;

/** Whole sentences, about PARAGRAPH_WORDS a paragraph. A line break the writer left ends one too. */
export function paragraphs(text: string, max = PARAGRAPH_WORDS): string[] {
  return plainMarks(text).split(/\n+/).flatMap((block) => {
    const out: string[] = [];
    for (const s of splitSentences(block.replace(/^\s*[-•]\s+/, ''))) {
      const last = out.at(-1);
      if (last !== undefined && wordCount(last) + wordCount(s) <= max) out[out.length - 1] = `${last} ${s}`;
      else out.push(s);
    }
    if (out.length > 1 && wordCount(out.at(-1)!) < TAIL_WORDS) {
      const tail = out.pop()!;
      out[out.length - 1] += ` ${tail}`;
    }
    return out;
  });
}
