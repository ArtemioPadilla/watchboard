/** Small layout rules of the brief: when its second beat comes, the card that fills a story without a photo, a KPI's source line. Pure, so the tests read it without the composition's fonts. */
import type { Word } from './types.js';

/** When the first sentence of a segment ends (seconds after its voice starts). */
export const firstSentenceEnd = (words: Word[]) => {
  const w = words.find((x) => /[.!?]$/.test(x.w));
  return w ? w.e + 0.25 : 2;
};

/** The photo and the context line arrive with the second sentence, or ~40% in when the first one runs long. */
export const secondBeat = (seg: { duration: number; words: Word[] }): number => Math.max(2.5, Math.min(firstSentenceEnd(seg.words), seg.duration * 0.42));

/** The captions' line in the brief, between the picture and the figure: what sits above ends at SLOT_BOTTOM. */
export const BRIEF_CAPTION = { top: 1138, size: 54 };
/** The height at which the brief's map puts the camera's centre. */
export const BRIEF_MAP_CY = 1920 * 0.47;
export const SLOT_BOTTOM = 1122;

/** The card's type and spacing, in pixels; a line holds at least 42 characters. */
export const CARD = { pad: 22, label: 34, gap: 14, line: 40, meta: 34, chars: 42, max: 350 };
const rowHeight = (text: string) => CARD.gap + Math.ceil(text.length / CARD.chars) * CARD.line + CARD.meta;
export const cardHeight = (texts: string[]) => 2 * CARD.pad + CARD.label + texts.reduce((n, x) => n + rowHeight(x), 0);
/** How many of the rows the slot has room for. */
export const cardRows = (texts: string[]) => texts.filter((_, k) => cardHeight(texts.slice(0, k + 1)) <= CARD.max).length;

/** Seconds a text needs to be read: three words a second and half a second to find it (after Leonxlnx/cinetic, MIT). */
export const readSeconds = (text: string) => text.split(/\s+/).filter(Boolean).length / 3 + 0.5;

/**
 * When the card arrives (after the push-in) and when each of its rows does:
 * the voice does not say them, so the next one waits until the one before
 * can have been read, and one there is no time to read stays out. Null when
 * not even the first fits.
 */
export function cardTiming(texts: string[], secondAt: number, end: number): { t0: number; at: number[] } | null {
  const t0 = secondAt + 1.2;
  const at: number[] = [];
  let t = t0 + 0.2;
  for (const text of texts.slice(0, cardRows(texts))) {
    if (t + readSeconds(text) > end - 0.55) break;
    at.push(t);
    t += readSeconds(text);
  }
  return at.length ? { t0, at } : null;
}

/** Width of one character of the 22 px mono line under a KPI's label. */
const MONO_22 = 13.3;

/**
 * A KPI's source and date on the one line there is room for: the source
 * without its parentheses, else only the date. Two lines pushed the story's
 * own source under the apps' buttons (every brief with a KPI until 2026-12-22).
 */
export function kpiMeta(source: string | undefined, asOf: string | undefined, width: number): string {
  const short = source?.replace(/\s*\([^)]*\)/g, '').trim();
  const fits = (x: string) => x.length * MONO_22 <= width;
  // "…via CNN, Dec 22 · as of DEC 22" says the day twice.
  const day = asOf?.match(/(?:[A-Z]{3} \d{1,2}|\d{1,2} [A-Z]{3})$/)?.[0].toLowerCase();
  const both = [short, short && day && short.toLowerCase().includes(day) ? undefined : asOf].filter(Boolean).join(' · ');
  return fits(both) ? both : asOf ?? (short && fits(short) ? short : '');
}

/** How much the row above a headline shrinks to stay on one line: 28 px JetBrains Mono is 16.8 px a character plus 2 of spacing. */
export const kickerScale = (left: string, right: string | undefined, width: number): number =>
  Math.max(0.65, Math.min(1, (width - 14 - (right ? 48 : 16)) / ((left.length + (right?.length ?? 0)) * 18.8)));

/** Longer headlines get a smaller size so four lines still fit above the map. */
export const headlineSize = (text: string) => (text.length <= 48 ? 84 : text.length <= 66 ? 74 : text.length <= 84 ? 64 : 56);
export const HEADLINE = { top: 336, width: 866 };
/** Width of a letter of the headline's type (Inter Tight, 800), in thousandths of its size. An accent does not change it. */
const LETTER: Record<string, number> = {
  ' ': 188, a: 562, b: 610, c: 568, d: 610, e: 573, f: 369, g: 612, h: 610, i: 256, j: 256, k: 566, l: 256, m: 900, n: 608, o: 591, p: 610, q: 610, r: 393, s: 547, t: 369, u: 607, v: 567, w: 834, x: 557, y: 567, z: 554,
  A: 743, B: 636, C: 732, D: 702, E: 589, F: 557, G: 738, H: 720, I: 257, J: 551, K: 674, L: 542, M: 896, N: 701, O: 760, P: 624, Q: 762, R: 634, S: 632, T: 649, U: 697, V: 743, W: 1035, X: 710, Y: 717, Z: 652,
  '1': 414, '.': 327, ',': 343, ':': 327, ';': 334, "'": 329, '’': 347, '!': 334, '¡': 327, '-': 443, '–': 500, '%': 847, '/': 373, '(': 354, ')': 354,
};
const HEADLINE_SPACING = -2;
const widthOf = (text: string, size: number) =>
  [...text.normalize('NFD').replace(/\p{M}/gu, '')].reduce((n, c) => n + ((LETTER[c] ?? 662) / 1000) * size + HEADLINE_SPACING, 0);

/**
 * Lines the headline takes, broken at the same places a browser breaks it.
 * Counting characters is not enough: long words leave room at the end of
 * each line, and in Spanish that is often one line more.
 */
export function headlineLines(headline: string): number {
  const size = headlineSize(headline);
  let lines = 1;
  let x = 0;
  for (const word of headline.trim().split(/(?<=[\s–-])/)) {
    if (x > 0 && x + widthOf(word.trimEnd(), size) > HEADLINE.width) {
      lines++;
      x = 0;
    }
    x += widthOf(word, size);
  }
  return lines;
}
/** Where the headline ends (lines × size). */
export function headlineBottom(headline: string): number {
  return HEADLINE.top + headlineLines(headline) * headlineSize(headline) * 1.03;
}
/** The context line under it: 40 px type, 1.2 line height, at least 40 characters a line. */
export const CONTEXT = { gap: 36, size: 40, leading: 48, chars: 40 };
export const contextBottom = (headline: string, context: string) => headlineBottom(headline) + CONTEXT.gap + Math.ceil(context.length / CONTEXT.chars) * CONTEXT.leading;

/** How visible a pin and its name are between the text above and the card or captions below: they fade before they touch either. */
export function pinFade(y: number, top: number, bottom: number): number {
  const clamp = (x: number) => Math.max(0, Math.min(1, x));
  return clamp((y - 22 - top) / 24) * clamp((bottom - 22 - y) / 24);
}
