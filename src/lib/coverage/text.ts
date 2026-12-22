/**
 * coverage/text.ts — headline text helpers for story coverage (W10). Pure.
 *
 * Headlines arrive in English, Spanish, Portuguese and French (the light
 * scan's feeds), so tokens are diacritic-folded and each language's function
 * words are dropped. Numbers are kept: "12 killed" and "40 killed" are two
 * different stories, and a figure is the most distinctive word a headline has.
 */

import { decodeEntities } from '../html-entities';

export const fold = (s: string): string => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');

const STOP_EN = 'a an the and or but of to in on at by for from with without into onto over under after before about as is are was were be been being has have had do does did will would can could may might must should this that these those it its his her their our your my he she they we you i not no yes than then there here who whom whose which what when where why how all any each more most other some such own same so very just also says say said new news live update updates latest video watch photos report reports via amid after over against up down out off again further once only'.split(' ');
const STOP_ES = 'el la los las un una unos unas y o pero de del al a en por para con sin sobre entre tras ante bajo desde hasta hacia segun es son fue fueron ser sera esta estan este esto estos estas ese esa eso esos esas lo le les se su sus que quien quienes cual cuales cuando donde como mas menos muy ya no si tambien hay ha han habia dice dicen dijo asi aqui ahora hoy otro otra otros otras todo todos toda todas cada nuevo nueva mientras'.split(' ');
const STOP_PT = 'o os a as um uma uns umas e ou mas de do da dos das ao aos em no na nos nas por pelo pela pelos pelas para com sem sobre entre apos ante desde ate que quem qual quais quando onde como mais menos muito ja nao sim tambem ha foi foram ser sera esta estao este isto estes estas esse essa isso se seu sua seus suas ele ela eles elas diz dizem disse hoje agora outro outra todo todos toda todas cada novo nova'.split(' ');
const STOP_FR = 'le la les un une des du de d l et ou mais au aux en dans par pour avec sans sur sous entre apres avant depuis jusqu vers que qui quoi dont ou quand comment plus moins tres deja ne pas oui aussi il elle ils elles on se sa son ses leur leurs ce cet cette ces est sont etait ete etre sera dit disent selon aujourd hui tout tous toute toutes chaque nouveau nouvelle'.split(' ');

export const STOPWORDS: ReadonlySet<string> = new Set([...STOP_EN, ...STOP_ES, ...STOP_PT, ...STOP_FR]);

const LANG_WORDS: Record<'en' | 'es' | 'pt' | 'fr', Set<string>> = {
  en: new Set(['the', 'of', 'and', 'to', 'in', 'for', 'on', 'with', 'after', 'says', 'is', 'as', 'over', 'by', 'from', 'at', 'amid']),
  es: new Set(['la', 'de', 'en', 'y', 'el', 'los', 'las', 'del', 'por', 'una', 'con', 'que', 'para', 'tras', 'se', 'al', 'su', 'sus', 'segun', 'esta']),
  pt: new Set(['de', 'e', 'em', 'o', 'os', 'do', 'da', 'dos', 'das', 'uma', 'com', 'que', 'para', 'no', 'na', 'nos', 'nas', 'ao', 'apos', 'sao', 'nao']),
  fr: new Set(['la', 'de', 'en', 'le', 'les', 'des', 'du', 'une', 'avec', 'que', 'pour', 'dans', 'sur', 'au', 'aux', 'est', 'apres', 'selon', 'et']),
};

export type HeadlineLang = 'en' | 'es' | 'pt' | 'fr';

/**
 * Best-guess language of a headline from its function words. `null` when no
 * language has two hits more than the next (a short headline of names).
 */
export function guessLang(text: string): HeadlineLang | null {
  const words = fold(text.toLowerCase()).split(/[^a-z]+/).filter(Boolean);
  const score = (Object.keys(LANG_WORDS) as HeadlineLang[]).map((l) => ({ l, n: words.filter((w) => LANG_WORDS[l].has(w)).length }));
  score.sort((a, b) => b.n - a.n);
  if (score[0].n < 2 || score[0].n === score[1].n) return null;
  return score[0].l;
}

/**
 * The headline without what wraps it in a feed: Google News's " - Outlet"
 * tail, a Bluesky post's trailing short link, "BREAKING:" style openers and
 * hashtags. What is left is the outlet's own words, quoted as-is on the page.
 */
export function cleanHeadline(title: string): string {
  let t = decodeEntities(title).replace(/\s+/g, ' ').trim();
  t = t.replace(/\s+(?:https?:\/\/)?[a-z0-9-]+(?:\.[a-z0-9-]+)+\/\S*$/i, '');
  t = t.replace(/^(?:breaking|just in|urgent|update|live)\s*[:\-–—|]\s*/i, '');
  t = t.replace(/(?:\s+#[\p{L}\p{N}_]+)+$/u, '');
  const m = t.match(/^(.*\S)\s+[-–—|]\s+([^-–—|]{2,60})$/);
  if (m && m[1].length >= 20) t = m[1];
  return t.trim();
}

function stem(w: string): string {
  if (/^\d/.test(w)) return w;
  if (w.length > 5 && w.endsWith('ing')) return w.slice(0, -3);
  if (w.length > 5 && (w.endsWith('es') || w.endsWith('os') || w.endsWith('as'))) return w.slice(0, -2);
  if (w.length > 4 && w.endsWith('ed')) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1);
  return w;
}

/** Significant tokens of a headline with the word each came from (first occurrence). */
export function tokenPairs(text: string): { token: string; surface: string }[] {
  const out: { token: string; surface: string }[] = [];
  const seen = new Set<string>();
  for (const word of text.replace(/[’'`"]/g, '').split(/[^\p{L}\p{N}]+/u)) {
    if (!word) continue;
    const raw = fold(word.toLowerCase());
    if (!/^[a-z0-9]+$/.test(raw)) continue;
    if (/^\d+$/.test(raw)) {
      // Years and single digits say little; other figures are kept.
      if (raw.length === 1 || /^(19|20)\d\d$/.test(raw)) continue;
    } else if (raw.length < 3 || STOPWORDS.has(raw)) continue;
    const t = stem(raw);
    if (!seen.has(t)) {
      seen.add(t);
      out.push({ token: t, surface: word.toLowerCase() });
    }
  }
  return out;
}

/** Significant tokens of a headline: folded, lowercased, stopwords dropped, lightly stemmed, numbers kept. */
export function tokens(text: string): string[] {
  return tokenPairs(text).map((p) => p.token);
}

/**
 * Key for "same wire text": two outlets running one agency story print the
 * same headline. Folded, punctuation-free, whitespace-collapsed.
 */
export function syndicationKey(headline: string): string {
  return fold(cleanHeadline(headline).toLowerCase()).replace(/[^a-z0-9]+/g, ' ').trim();
}

/** Short stable hash (FNV-1a, base 36) for ids that must not change between runs. */
export function shortHash(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}
