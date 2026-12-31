/**
 * old-details.ts — the texts written before the rules of 20 Dec 2026, against
 * the pages they cite. Pure.
 *
 * A sample of 70 figures and facts read by hand on 30 Dec 2026 had 14 wrong:
 * every one of the nine news items among them was older than those rules, and
 * most had one true sentence padded with others no source says (a "76 %
 * unfunded", "the deadliest day since", a WHO quote). No model is needed to
 * see that a page does not print a figure: a sentence that gives one, a
 * record or a quotation that none of its event's pages has is taken out.
 *
 * Only when every page was read, whole and long enough: one that could not be
 * opened proves nothing. Nothing is written, only removed, and never the
 * first sentence, nor one that counts victims (a toll raised since is what the
 * reader needs, and the cited page may be the earlier one): those go to `ask`.
 */
import { aboutLabel } from './figure-link';
import { plainWords, quoteSegments } from './evidence-check.js';

/** Characters of a page under which it was a wall, a video or a stub. */
export const PAGE_MIN = 1_500;

const TENS = ['twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
const UNITS = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];
const NUMBER_WORDS: Record<string, string> = {
  ...Object.fromEntries(['thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'].map((w, i) => [w, String(13 + i)])),
  ...Object.fromEntries(TENS.flatMap((t, i) => [[t, String(20 + i * 10)], ...UNITS.map((u, j) => [`${t} ${u}`, String(21 + i * 10 + j)])])),
  hundred: '100', dozen: '12', half: '50',
  one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9', ten: '10', eleven: '11', twelve: '12', first: '1st', second: '2nd', third: '3rd' };

/** "3.5 million, $75B, 1,400" → 3.5, 75, 1400. A thousands mark goes, a decimal one is a point. */
export function numbersOf(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/\d+(?:[.,\u00a0\u202f ]\d{3})+(?!\d)|\d+(?:[.,]\d+)?/g)) {
    const grouped = /^\d{1,3}(?:[.,\u00a0\u202f ]\d{3})+$/.test(m[0]);
    out.push(grouped ? m[0].replace(/\D/g, '') : m[0].replace(',', '.').replace(/\.0+$/, ''));
  }
  return out;
}

export function sentencesOf(detail: string): string[] {
  return detail.split(/(?<=[.!?]["'”’)]?)\s+(?=["'“‘(]?\p{Lu}|\d)/u).reduce<string[]>((out, s) => {
    // "U.S. Navy", "Gen. Dan Caine", "Sept. 3": the dot did not end a sentence.
    const last = out.at(-1);
    if (last !== undefined && /(?:\b(?:[A-Z]|Mr|Mrs|Ms|Dr|Gen|Lt|Col|Sgt|Sen|Rep|Gov|St|No|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sept?|Oct|Nov|Dec|vs|approx|Inc|Ltd|Co)\.|\b[A-Z]\.[A-Z]\.)$/.test(last)) out[out.length - 1] = `${last} ${s}`;
    else out.push(s);
    return out;
  }, []);
}

const RECORD = /\b(?:deadliest|largest|biggest|highest|lowest|worst|record(?:-breaking| high| low)?|unprecedented|first[- ]ever|(?:the|its|his|her) first|for the first time|most (?:lethal|intense|significant|severe))\b/i;

/**
 * Digits nobody has to print: the count of days of a war, which is ours
 * ("Day 1,555 of Russia's full-scale invasion", "(Day 87 of …)"), and the
 * name of a weapon or an aircraft (S8000, Tu-142, KN-23, 9M729).
 */
const NOT_FIGURES = /\b[Dd]ay \d[\d,]*(?:[–-]\d[\d,]*)?\b|\b\d{0,2}[A-Za-z]*[A-Z][A-Za-z]*-?\d+[A-Za-z]*(?:[/-][A-Z]*\d+[A-Za-z]*)*\b/g;
const figuresOf = (s: string): string[] => numbersOf(s.replace(NOT_FIGURES, ' '));

const VICTIMS = /\b(?:kill\w*|dead|deaths?|die[ds]?|wound\w*|injur\w*|casualt\w*|fatalit\w*|toll|missing|victims?|bod(?:y|ies))\b/i;
/** A sentence that leans on the one before it. */
const LEANS = /^(?:This|That|These|Those|It|They|Both|He|She|Such|The (?:latter|figure|number|total|move|same|result))\b/;
const ENGLISH = /\b(?:the|and|that|with|from)\b/g;

export interface OldEvent { title: string; year: string; detail: string }
export interface Reading { kept: string; removed: { sentence: string; why: string }[]; ask?: string }

/** What of an event's text none of its pages supports. Null when the pages do not let one say. */
/**
 * A section, a tag or an index ("/rubric-ato", "/tag/war/", "/en/"): it showed
 * the story that day and shows others now, so what it does not say proves
 * nothing. An article's address ends in a long name or a number.
 */
export function isSection(url: string): boolean {
  const u = new URL(url);
  const last = u.pathname.split('/').filter(Boolean).at(-1) ?? '';
  return !/\d{3,}/.test(u.pathname + u.search) && last.length < 24 && !/-.*-.*-/.test(last);
}

/** Share of the title's words the pages have, under which they tell something else. */
export const ABOUT_MIN = 0.4;

export function readAgainst(event: OldEvent, pages: readonly string[]): Reading | null {
  if (!pages.length || pages.some((p) => p.length < PAGE_MIN)) return null;
  const all = pages.join('\n');
  if (aboutLabel(event.title, all) < ABOUT_MIN) return { kept: event.detail, removed: [], ask: 'the pages tell something else' };
  const have = new Set(numbersOf(all));
  const words = ` ${plainWords(all)} `;
  // "Dix-neuf personnes": in a page of another language a small number may be spelled out.
  const foreign = pages.some((p) => (p.match(ENGLISH)?.length ?? 0) < p.length / 400);
  const said = (n: string): boolean => have.has(n) || (foreign && Number(n) <= 20) || (n.includes('.') && have.has(String(Math.round(Number(n)))))
    || Object.entries(NUMBER_WORDS).some(([w, d]) => d === n && words.includes(` ${w} `));
  // The event's own day is ours to say; so are years.
  const own = new Set(numbersOf(event.year));
  const free = (n: string): boolean => own.has(n) || /^(?:19|20)\d\d$/.test(n);

  const kept: string[] = [];
  const removed: Reading['removed'] = [];
  let ask: string | undefined;
  const sentences = sentencesOf(event.detail);
  let cut = false;
  sentences.forEach((s, i) => {
    // Days ("May 14", "14 May") are read with the page's other numbers: a day it does not print is as unsupported as a toll.
    const missing = figuresOf(s).filter((n) => !free(n) && !said(n));
    const record = RECORD.exec(s)?.[0];
    const quoted = [...s.matchAll(/(?<=^|[\s(])["“‘']((?:[^"”“]|(?<=\w)['’](?=\w))+?)["”’'](?=$|[\s.,;:)?!])/g)].flatMap((m) => quoteSegments(m[1])).filter((q) => q.split(' ').length >= 3);
    const why = missing.length ? `no page prints ${missing.slice(0, 3).join(', ')}`
      : quoted.some((q) => !words.includes(` ${q} `)) ? 'no page prints the quotation'
      : record && !words.includes(` ${plainWords(record)} `) ? `no page says "${record}"` : '';
    const leans = !why && cut && LEANS.test(s) && !VICTIMS.test(s);
    cut = false;
    if (!why && !leans) kept.push(s);
    else if (why && (i === 0 || VICTIMS.test(s))) { ask ??= why; kept.push(s); }
    else { cut = true; removed.push({ sentence: s, why: why || 'leans on the sentence before it' }); }
  });
  return { kept: kept.join(' '), removed, ...(ask ? { ask } : {}) };
}
