/**
 * glossary.ts — what an acronym means, said where it first appears (plan 5.1).
 *
 * The events of a month use some 240 acronyms, and the same letters mean
 * different things in different topics: RSF is a paramilitary force in Sudan,
 * an IMF loan in Pakistan and a press freedom group anywhere else. So every
 * entry of `src/data/glossary.json` may be limited to some topics, or kept out
 * of some, and a test holds that no topic reads one acronym in two ways.
 *
 * `glossarist()` splits a text at the first appearance of each acronym on the
 * page; `GlossedText.astro` draws it. English and Spanish only: a French or
 * Portuguese page keeps its text whole.
 *
 * Pure: no I/O.
 */
import entries from '../data/glossary.json';

export type GlossaryLocale = 'en' | 'es';

export interface GlossaryWords {
  /** How texts in this language write it; none when the language does not use one. */
  terms: string[];
  name: string;
  /** One sentence. */
  note: string;
}

export interface GlossaryEntry {
  id: string;
  /** Only in these topics. */
  topics?: string[];
  /** In every topic but these. */
  except?: string[];
  en: GlossaryWords;
  es: GlossaryWords;
}

export const GLOSSARY: readonly GlossaryEntry[] = entries as GlossaryEntry[];

export interface Explained {
  id: string;
  /** As the text writes it. */
  text: string;
  /** Absent when it only repeats the acronym (TASS). */
  name?: string;
  note: string;
  /** Set when the explanation is not in the language of the text around it. */
  lang?: GlossaryLocale;
}
export type GlossPart = string | Explained;

export const inScope = (e: GlossaryEntry, topic: string): boolean =>
  e.topics ? e.topics.includes(topic) : !e.except?.includes(topic);

const tables = new Map<string, Map<string, GlossaryEntry>>();
/** Acronym → its meaning in one topic, as texts in `lang` write it. */
export function termsOf(topic: string, lang: GlossaryLocale): Map<string, GlossaryEntry> {
  const key = `${lang}|${topic}`;
  let table = tables.get(key);
  if (!table) {
    table = new Map();
    for (const e of GLOSSARY) if (inScope(e, topic)) for (const t of e[lang].terms) table.set(t, e);
    tables.set(key, table);
  }
  return table;
}

/** A word, hyphens inside: "PD-L1", "JNIM-led", "COVID-19". */
const WORD = /[\p{L}\p{N}]+(?:-[\p{L}\p{N}]+)*/gu;
/** A capitalised word that is no acronym of the table: "ACTIVE FRONTS" is a heading, and its "WHO" a pronoun. */
const SHOUTED = /^\p{Lu}{4,}$/u;

interface Word { text: string; at: number }

/** The acronym a word is or begins with: "JNIM", "MEPs", "JNIM-led"; not the one in "CAR-T" or "FLA-JNIM". */
function acronymIn(word: string, table: ReadonlyMap<string, GlossaryEntry>): string | null {
  if (table.has(word)) return word;
  const [head, ...tail] = word.split('-');
  if (tail.some((t) => !/^\p{Ll}/u.test(t))) return null;
  if (table.has(head)) return head;
  return !tail.length && word.endsWith('s') && table.has(word.slice(0, -1)) ? word.slice(0, -1) : null;
}

export interface Glossarist {
  /** The text in parts, each acronym not met before on this page with its explanation. */
  (text: string, opts?: { topic?: string; lang?: string }): GlossPart[];
}

/**
 * One per page, called in reading order: it remembers what it has explained.
 * `lang` is the language of the text, the page's own when absent.
 */
export function glossarist(locale: string, topic = ''): Glossarist {
  const page = locale === 'en' || locale === 'es' ? locale : null;
  const seen = new Set<string>();
  return (text, opts = {}) => {
    const lang = opts.lang === 'en' || opts.lang === 'es' ? opts.lang : page;
    if (!page || !lang || !text) return text ? [text] : [];
    const table = termsOf(opts.topic ?? topic, lang);
    const words: Word[] = [...text.matchAll(WORD)].map((m) => ({ text: m[0], at: m.index }));
    const shouts = (w: Word | undefined, between: string) => !!w && /^\s+$/.test(between) && SHOUTED.test(w.text) && !table.has(w.text);
    const parts: GlossPart[] = [];
    let from = 0;
    words.forEach((w, i) => {
      const term = acronymIn(w.text, table);
      const e = term ? table.get(term) : undefined;
      if (!term || !e || seen.has(e.id)) return;
      const end = w.at + w.text.length;
      // An address or a handle ("OKO.press", "@FIFA"), or a line in capitals.
      if (/[@#$_.]$/.test(text.slice(0, w.at)) || /^[._]\p{L}/u.test(text.slice(end))) return;
      const [before, after] = [words[i - 1], words[i + 1]];
      if (before && shouts(before, text.slice(before.at + before.text.length, w.at))) return;
      if (after && shouts(after, text.slice(end, after.at))) return;
      seen.add(e.id);
      if (w.at > from) parts.push(text.slice(from, w.at));
      const said = e[page];
      parts.push({ id: e.id, text: term, ...(said.name !== term ? { name: said.name } : {}), note: said.note, ...(lang !== page ? { lang: page } : {}) });
      from = w.at + term.length;
    });
    if (from < text.length) parts.push(text.slice(from));
    return parts;
  };
}
