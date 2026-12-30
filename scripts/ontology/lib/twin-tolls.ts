/**
 * twin-tolls.ts — two topics that tell one incident with another number of
 * dead or injured. Pure, no model.
 *
 * On 2026-12-30, 33 pairs of grouped events disagreed (ukraine 4 killed and
 * ukraine-war 5 at one shopping centre; israel 31 officers injured and
 * israel-palestine 13 at one rally): the first account is written with the
 * first count, the other topic hears the later one, and nobody goes back.
 * Some pairs are two scopes, a street and the whole region, so this only says
 * where to look: the agents get the topic's own pairs first in their context
 * (ingest-context.ts), and check-kpi-contradictions.ts lists all of them.
 */
import type { Happening } from '../../../src/lib/ontology/schemas';

const WORDS: Readonly<Record<string, number>> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, twenty: 20 };
const NUM = String.raw`(?<![-\d.,])(\d{1,3}(?:,\d{3})+|\d+|${Object.keys(WORDS).join('|')})(?![-\d]|,\d|\.\d|\s*(?:%|(?:percent|years?|months?|days?|hours?|km|miles|times)\b))`;
const ABOUT = String.raw`(?:at least |more than |over |about |around |nearly |another |up to )?`;
const VERB = { killed: 'kill(?:s|ed|ing)?', injured: '(?:injur|wound)(?:e|es|ed|ing|s)?' } as const;
const STATE = { killed: '(?:killed|dead|die[sd]?)', injured: '(?:injured|wounded|hurt)' } as const;
export type Measure = keyof typeof VERB;
const MEASURES: readonly Measure[] = ['killed', 'injured'];

/** Every count of killed, or of injured, a title gives. */
export function tollsOf(title: string, measure: Measure): number[] {
  const between = String.raw`(?: (?!and\b|kill|injur|wound)[\w'’-]+){0,2}`;
  const found = [
    new RegExp(String.raw`\b${VERB[measure]} ${ABOUT}${NUM}`, 'gi'),
    new RegExp(String.raw`${NUM}${between} ${STATE[measure]}\b`, 'gi'),
  ].flatMap((re) => [...title.matchAll(re)].map((m) => WORDS[m[1].toLowerCase()] ?? Number(m[1].replace(/,/g, ''))));
  return [...new Set(found)].filter((n) => n > 0).sort((a, b) => a - b);
}

export interface TwinToll {
  happening: string;
  date: string;
  measure: Measure;
  a: { tracker: string; event: string; title: string; counts: number[] };
  b: { tracker: string; event: string; title: string; counts: number[] };
}

/** Pairs of one happening whose titles count the same thing and share no count. */
export function twinTolls(happenings: readonly Happening[], since: string): TwinToll[] {
  const out: TwinToll[] = [];
  for (const h of happenings) {
    if (h.date < since) continue;
    h.members.forEach((a, i) => h.members.slice(i + 1).forEach((b) => {
      for (const measure of MEASURES) {
        const [ca, cb] = [tollsOf(a.title, measure), tollsOf(b.title, measure)];
        if (!ca.length || !cb.length || ca.some((n) => cb.includes(n))) continue;
        const side = (m: typeof a, counts: number[]) => ({ tracker: m.tracker, event: m.event, title: m.title, counts });
        out.push({ happening: h.id, date: h.date, measure, a: side(a, ca), b: side(b, cb) });
      }
    }));
  }
  return out.sort((x, y) => y.date.localeCompare(x.date) || x.happening.localeCompare(y.happening));
}
