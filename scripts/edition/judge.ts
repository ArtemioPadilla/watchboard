/**
 * judge.ts — what of the session's text goes into the edition (plan 1.2).
 *
 * The session translates and says in one sentence why each story matters. The
 * rules decide, not the model: a figure that is not in the tracker's data, a
 * name nobody mentioned, a Spanish text that does not read as Spanish or adds
 * a number → that line is left out and the story goes without it. The stories,
 * their order and their English text are never the session's.
 *
 * Pure: no I/O.
 */
import type { Edition, EditionNext, EditionStory, Upcoming } from '../../src/lib/edition.js';
import { NEXT_MAX } from '../../src/lib/edition.js';
import { splitSentences } from '../../src/lib/digest-text.js';
import { extractFigures, figureSet, isGrounded, pipelineSpeak } from '../lib/social-judge.js';
import { houseSpanish } from '../lib/house-style.js';
import { misleadingTerm } from '../lib/spanish-terms.js';
import { checkSpanishSummary } from '../lib/spanish-channels.js';

export const TITLE_ES = { min: 15, max: 170 };
export const TEXT_ES_MAX = 620;
export const WHY = { min: 40, max: 260 };
export const NEXT_TEXT = { min: 15, max: 170 };

export interface RawStory { tracker?: unknown; eventId?: unknown; titleEs?: unknown; textEs?: unknown; whyEn?: unknown; whyEs?: unknown; titleFr?: unknown; whyFr?: unknown; titlePt?: unknown; whyPt?: unknown }
export interface RawNext { tracker?: unknown; eventId?: unknown; day?: unknown; en?: unknown; es?: unknown }
export interface RawTexts { stories?: RawStory[]; next?: RawNext[] }

export interface Judged { edition: Edition; accepted: number; refused: { where: string; reason: string }[] }

const clean = (s: unknown): string => (typeof s === 'string' ? s.replace(/\s+/g, ' ').trim() : '');
const fold = (s: string): string => s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '');

/** Selling, predicting or judging: a line that explains does not need it. */
const NOT_EXPLAINING = /\b(?:game[- ]changer|unprecedented|shocking|stunning|must[- ]read|will (?:certainly|surely|undoubtedly|inevitably)|(?:proves|shows) (?:once again|that no one)|everyone should|we (?:must|should|believe)|our readers|sin precedentes|impactante|sin duda|debemos|creemos)\b/i;

/** Titles and features that are capitalised without naming anyone; the name beside them is checked. */
const GENERIC = new Set(('strait sea gulf river port bay cape mount lake island islands north south east west northern southern eastern western central '
  + 'president prime minister ministry parliament senate house congress court supreme council government state states united nations security army navy party '
  + 'monday tuesday wednesday thursday friday saturday sunday christmas').split(' '));
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

/** Capitalised words of `text` that `corpus` never mentions (a sentence's first word aside). */
export function unknownNames(text: string, corpus: string): string[] {
  const known = new Set(fold(corpus).split(/[^\p{L}\p{N}]+/u));
  const out: string[] = [];
  for (const s of splitSentences(text)) {
    s.split(/\s+/).slice(1).forEach((w) => {
      for (const part of w.split(/[-–—/’']/)) {
        const bare = part.replace(/[^\p{L}\p{N}]/gu, '');
        if (!/^\p{Lu}[\p{L}\p{N}]{2,}$/u.test(bare)) continue;
        const f = fold(bare);
        if (GENERIC.has(f)) continue;
        // "February" is grounded by "Feb", and either by a date in it.
        const month = MONTHS.findIndex((m) => m === f || (m.slice(0, 3) === f && f.length === 3));
        if (month >= 0 && (known.has(f.slice(0, 3)) || new RegExp(`\\b\\d{4}-${String(month + 1).padStart(2, '0')}-\\d{2}\\b`).test(corpus))) continue;
        // "Ukrainian" is grounded by "Ukraine", "Venezuelans" by "Venezuela".
        if (known.has(f) || (f.length >= 5 && [...known].some((k) => k.length >= 4 && (k.startsWith(f.slice(0, 5)) || f.startsWith(k))))) continue;
        out.push(bare);
      }
    });
  }
  return out;
}

/** Numbers written as words, in English and Spanish; "one" and "two" are left alone ("both", "pair", "un"). */
const NUMBER_WORDS: Record<string, number> = {};
[['three', 'third', 'tres', 'tercer', 'tercera', 'tercero'], ['four', 'fourth', 'cuatro', 'cuarto', 'cuarta'], ['five', 'fifth', 'cinco', 'quinto', 'quinta'],
  ['six', 'sixth', 'seis', 'sexto', 'sexta'], ['seven', 'seventh', 'siete', 'septimo', 'septima'], ['eight', 'eighth', 'ocho', 'octavo', 'octava'],
  ['nine', 'ninth', 'nueve', 'noveno', 'novena'], ['ten', 'tenth', 'diez', 'decimo', 'decima'], ['eleven', 'eleventh', 'once'], ['twelve', 'twelfth', 'doce'],
].forEach((words, i) => { for (const w of words) NUMBER_WORDS[w] = i + 3; });

/** Every number a text states up to 12, as digits or words. ISO dates are not counts. */
export function smallNumbers(text: string): Set<number> {
  const t = fold(text.replace(/\b\d{4}-\d{2}-\d{2}\b/g, ' '));
  const out = new Set<number>();
  for (const w of t.split(/[^a-z0-9]+/)) {
    const n = NUMBER_WORDS[w] ?? (/^\d{1,2}$/.test(w) ? Number(w) : NaN);
    if (n >= 3 && n <= 12) out.add(n);
  }
  return out;
}

const missingNumbers = (text: string, corpus: string): number[] => {
  const known = smallNumbers(corpus);
  return [...smallNumbers(text)].filter((n) => !known.has(n));
};

/** "The first" (not "the first of three"), "the worst", "a record": somebody has to have said it. */
const RANKS = /\b(?:first(?! of\b)|largest|biggest|worst|deadliest|highest|lowest|record|longest|oldest|strongest|fastest|never|ever)\b/gi;
const unstatedRanks = (text: string, corpus: string): string[] => {
  const known = new Set(fold(corpus).split(/[^a-z]+/));
  return [...new Set((text.match(RANKS) ?? []).map(fold))].filter((w) => !known.has(w));
};

function lineProblem(text: string, limits: { min: number; max: number }): string | null {
  if (!text) return 'missing';
  if (text.length < limits.min) return `too short (${text.length})`;
  if (text.length > limits.max) return `too long (${text.length} > ${limits.max})`;
  if (/[!?¡¿]/.test(text)) return 'a question or an exclamation';
  if (/https?:|#\w/.test(text)) return 'a link or a hashtag';
  const speak = pipelineSpeak(text);
  if (speak) return `talks about the pipeline ("${speak}")`;
  const sell = NOT_EXPLAINING.exec(text);
  return sell ? `sells or predicts ("${sell[0]}")` : null;
}

const newFigures = (text: string, corpus: string): string[] => {
  const known = figureSet(corpus);
  return extractFigures(text).filter((f) => !isGrounded(f, known));
};

/** English grounded in `corpus` (one sentence unless told otherwise), or the reason it is not. */
export function englishProblem(text: string, corpus: string, limits: { min: number; max: number }, maxSentences = 1): string | null {
  const p = lineProblem(text, limits);
  if (p) return p;
  if (splitSentences(text).length > maxSentences) return maxSentences === 1 ? 'more than one sentence' : `more than ${maxSentences} sentences`;
  const figures = newFigures(text, corpus);
  if (figures.length) return `figures not in the data: ${figures.join(', ')}`;
  const counted = missingNumbers(text, corpus);
  if (counted.length) return `counts nobody stated: ${counted.join(', ')}`;
  const ranks = unstatedRanks(text, corpus);
  if (ranks.length) return `a rank nobody stated: ${ranks.join(', ')}`;
  const names = unknownNames(text, corpus);
  return names.length ? `names not in the data: ${names.join(', ')}` : null;
}

/** The Spanish of `english`: reads as Spanish, says no figure the English does not. */
export function spanishProblem(text: string, english: string, limits: { min: number; max: number }): string | null {
  const p = lineProblem(text, limits);
  if (p) return p;
  const figures = [...newFigures(text, english), ...missingNumbers(text, english)];
  return figures.length ? `figures the English does not have: ${figures.join(', ')}` : misleadingTerm(english, text);
}

/** Small words that give a language away, and the ones that say it is another. */
const HOME_LOCALES = {
  fr: {
    name: 'French',
    own: /(?<!\p{L})(?:le|la|les|des|du|de|et|en|une?|dans|pour|par|sur|avec|après|selon|plus|que|qui|aux?|est|sont|ont|son|sa|ses)(?!\p{L})|(?<!\p{L})[dlnsjq][’'](?=\p{L})/giu,
    other: /(?<!\p{L})(?:the|of|and|to|is|for|with|by|from|el|los|del|y|con|una|tras|según|o|os|do|da|dos|em|um|uma|após|não)(?!\p{L})/giu,
    small: { trois: 3, troisieme: 3, quatre: 4, quatrieme: 4, cinq: 5, cinquieme: 5, six: 6, sixieme: 6, sept: 7, septieme: 7, huit: 8, huitieme: 8, neuf: 9, neuvieme: 9, dix: 10, dixieme: 10, onze: 11, douze: 12 },
  },
  pt: {
    name: 'Portuguese',
    own: /(?<!\p{L})(?:o|a|os|as|do|da|dos|das|de|e|em|um|uma|no|na|nos|nas|para|por|com|após|segundo|mais|que|ao|à|às|é|são|foi|foram|não)(?!\p{L})/giu,
    other: /(?<!\p{L})(?:the|of|and|to|is|for|with|by|from|el|los|las|del|y|con|una|tras|según|más|le|les|du|et|une|dans|avec|après)(?!\p{L})/giu,
    small: { tres: 3, terceiro: 3, terceira: 3, quatro: 4, quarto: 4, quarta: 4, cinco: 5, quinto: 5, quinta: 5, seis: 6, sexto: 6, sexta: 6, sete: 7, setimo: 7, setima: 7, oito: 8, oitavo: 8, oitava: 8, nove: 9, nono: 9, nona: 9, dez: 10, decimo: 10, decima: 10, onze: 11, doze: 12 },
  },
} as const;

/** The French or Portuguese of `english` (the home page's title and reason): reads as such, says no figure the English does not. */
export function homeTextProblem(text: string, english: string, locale: 'fr' | 'pt', limits: { min: number; max: number }): string | null {
  const p = lineProblem(text, limits);
  if (p) return p;
  const { name, own, other, small } = HOME_LOCALES[locale];
  const mine = (text.match(own) ?? []).length;
  if (mine < 2 || mine <= (text.match(other) ?? []).length) return `does not read as ${name}`;
  // "13 392": the thousands of French, one figure and not two. "la quinta-feira" is a Thursday.
  const joined = text.replace(/(?<=\d)[ \u00a0\u202f](?=\d{3}(?!\d))/g, ',').replace(/(?:segunda|terça|quarta|quinta|sexta)-feira/gi, ' ');
  const known = smallNumbers(english);
  const counts = fold(joined).split(/[^a-z0-9]+/).map((w) => (small as Record<string, number>)[w] ?? (/^\d{1,2}$/.test(w) ? Number(w) : 0)).filter((n) => n >= 3 && n <= 12 && !known.has(n));
  const figures = [...new Set([...newFigures(joined, english), ...counts])];
  return figures.length ? `figures the English does not have: ${figures.join(', ')}` : null;
}

export function judgeTexts(
  draft: Edition,
  raw: unknown,
  /** What the session was shown about a story, by `tracker/eventId`; about an upcoming date's event, by `next tracker/eventId`. */
  corpus: ReadonlyMap<string, string>,
  upcoming: readonly Upcoming[],
): Judged {
  const texts: RawTexts = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as RawTexts) : {};
  const list = <T>(x: unknown): T[] => (Array.isArray(x) ? x.filter((i) => i && typeof i === 'object') : []) as T[];
  const refused: Judged['refused'] = [];
  let accepted = 0;
  const keep = (where: string, reason: string | null): boolean => {
    if (reason) refused.push({ where, reason }); else accepted++;
    return !reason;
  };

  const stories = draft.stories.map((s): EditionStory => {
    const key = `${s.tracker}/${s.eventId}`;
    const r = list<RawStory>(texts.stories).find((x) => x.tracker === s.tracker && x.eventId === s.eventId);
    if (!r) { keep(key, 'the session wrote nothing for it'); return s; }
    const out: EditionStory = { ...s, title: { ...s.title }, text: { ...s.text } };
    // Title and text go together: half a story in Spanish is not a Spanish story.
    if (!s.title.es || !s.text.es) {
      const [title, text] = [houseSpanish(clean(r.titleEs), s.title.en), houseSpanish(clean(r.textEs), s.text.en)];
      const together = checkSpanishSummary(`${title}. ${text}`.slice(0, 318), `${s.title.en}. ${s.text.en}`);
      const problem = spanishProblem(title, `${s.title.en} ${s.text.en}`, TITLE_ES)
        ?? spanishProblem(text, `${s.title.en} ${s.text.en}`, { min: 40, max: TEXT_ES_MAX })
        ?? (together.ok ? null : together.reason);
      if (keep(`${key} · Spanish`, problem)) { out.title.es = title; out.text.es = text; }
    }
    const why = clean(r.whyEn);
    if (keep(`${key} · why`, englishProblem(why, corpus.get(key) ?? `${s.title.en} ${s.text.en}`, WHY))) {
      const es = houseSpanish(clean(r.whyEs), why);
      const spanish = checkSpanishSummary(es, why);
      const problem = spanishProblem(es, why, { min: WHY.min, max: 300 }) ?? (spanish.ok ? null : spanish.reason);
      out.why = keep(`${key} · why in Spanish`, problem) ? { en: why, es } : { en: why };
    }
    for (const [locale, title, reason] of [['fr', clean(r.titleFr), clean(r.whyFr)], ['pt', clean(r.titlePt), clean(r.whyPt)]] as const) {
      const { name } = HOME_LOCALES[locale];
      if (!keep(`${key} · title in ${name}`, homeTextProblem(title, `${s.title.en} ${s.text.en}`, locale, TITLE_ES))) continue;
      out.title[locale] = title;
      if (out.why && keep(`${key} · why in ${name}`, homeTextProblem(reason, out.why.en, locale, { min: WHY.min, max: 320 }))) out.why[locale] = reason;
    }
    return out;
  });

  const next: EditionNext[] = [];
  for (const r of list<RawNext>(texts.next)) {
    if (next.length >= NEXT_MAX) break;
    const u = upcoming.find((x) => x.day === r.day && x.tracker === r.tracker && x.eventId === r.eventId);
    const where = `next ${clean(r.day)} ${clean(r.tracker)}`;
    if (!u) { keep(where, 'not one of the dates offered'); continue; }
    if (next.some((n) => n.day === u.day && n.tracker === u.tracker)) { keep(where, 'twice'); continue; }
    // A line of a list of dates, like the topics' own: no full stop.
    const en = clean(r.en).replace(/(?<=[\p{L}\p{N})%])\.$/u, '');
    const grounds = `${u.sentence} ${corpus.get(`next ${u.tracker}/${u.eventId}`) ?? ''}`;
    if (!keep(where, englishProblem(en, grounds, NEXT_TEXT))) continue;
    const es = houseSpanish(clean(r.es), en);
    const problem = spanishProblem(es, `${en} ${u.day}`, { min: NEXT_TEXT.min, max: 200 });
    next.push({ day: u.day, tracker: u.tracker, eventId: u.eventId, eventDay: u.eventDay, text: keep(`${where} · Spanish`, problem) ? { en, es } : { en } });
  }
  next.sort((a, b) => a.day.localeCompare(b.day));
  return { edition: { ...draft, stories, next }, accepted, refused };
}
