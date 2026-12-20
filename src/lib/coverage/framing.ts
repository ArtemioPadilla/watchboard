/**
 * coverage/framing.ts — how groups of outlets worded the same story, by
 * counting words: no model, nothing paraphrased. Pure.
 *
 * Distinctive words: weighted log-odds ratio with an informative Dirichlet
 * prior (Monroe, Colaresi & Quinn 2008, "Fightin' Words"), each group against
 * the rest of the story's headlines, the prior taken from the story's own
 * word counts; counts are headlines using the word. One headline's phrasing
 * is never presented as a group's (MIN_DOCS).
 *
 * Only headlines in the story's main language are compared (a Spanish word
 * is "distinctive" against English headlines for the wrong reason); the
 * others are still quoted.
 */
import { tokenPairs } from './text';

/**
 * Stories have a handful of headlines, so the z-score ranks rather than
 * proves: a word is shown only when it also appears in at least MIN_DOCS of
 * the group's headlines and in a share of them at least MIN_SHARE_GAP above
 * its share in the other headlines. The page shows both counts.
 */
export const Z_MIN = 1;
export const MIN_SHARE_GAP = 0.5;
export const MIN_DOCS = 2;
export const PRIOR_STRENGTH = 10;
export const MAX_WORDS = 5;

export interface FramingDoc { group: string; text: string }
export interface DistinctiveWord { word: string; z: number; count: number; groupDocs: number; restCount: number; restDocs: number }

/** Distinctive words per group (groups with fewer than MIN_DOCS headlines get none). */
export function distinctiveWords(docs: FramingDoc[]): Map<string, DistinctiveWord[]> {
  const groups = [...new Set(docs.map((d) => d.group))];
  const docCount = new Map<string, Map<string, number>>(); // group → token → docs using it
  const surface = new Map<string, Map<string, number>>();
  const total = new Map<string, number>();
  for (const d of docs) {
    const m = docCount.get(d.group) ?? new Map<string, number>();
    for (const { token, surface: s } of tokenPairs(d.text)) {
      m.set(token, (m.get(token) ?? 0) + 1);
      total.set(token, (total.get(token) ?? 0) + 1);
      const sm = surface.get(token) ?? new Map<string, number>();
      sm.set(s, (sm.get(s) ?? 0) + 1);
      surface.set(token, sm);
    }
    docCount.set(d.group, m);
  }
  const N = [...total.values()].reduce((a, b) => a + b, 0);
  const out = new Map<string, DistinctiveWord[]>();
  if (!N || groups.length < 2) return out;
  const a0 = PRIOR_STRENGTH;
  for (const g of groups) {
    const nDocs = docs.filter((d) => d.group === g).length;
    const mine = docCount.get(g)!;
    if (nDocs < MIN_DOCS) { out.set(g, []); continue; }
    const ni = [...mine.values()].reduce((a, b) => a + b, 0);
    const nj = N - ni;
    const words: DistinctiveWord[] = [];
    for (const [w, yi] of mine) {
      if (yi < MIN_DOCS) continue;
      const yw = total.get(w)!;
      const yj = yw - yi;
      const aw = (a0 * yw) / N;
      const li = Math.log((yi + aw) / (ni + a0 - yi - aw));
      const lj = Math.log((yj + aw) / (nj + a0 - yj - aw));
      const z = (li - lj) / Math.sqrt(1 / (yi + aw) + 1 / (yj + aw));
      const restDocs = docs.length - nDocs;
      const gap = yi / nDocs - (restDocs ? yj / restDocs : 0);
      if (z >= Z_MIN && gap >= MIN_SHARE_GAP) {
        const best = [...surface.get(w)!.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0];
        words.push({ word: best, z: Math.round(z * 100) / 100, count: yi, groupDocs: nDocs, restCount: yj, restDocs });
      }
    }
    out.set(g, words.sort((a, b) => b.z - a.z || a.word.localeCompare(b.word)).slice(0, MAX_WORDS));
  }
  return out;
}

/** The language most of the headlines are in (ties: English, then alphabetical). */
export function mainLanguage(langs: (string | null)[]): string | null {
  const c = new Map<string, number>();
  for (const l of langs) if (l) c.set(l, (c.get(l) ?? 0) + 1);
  return [...c.entries()].sort((a, b) => b[1] - a[1] || (a[0] === 'en' ? -1 : b[0] === 'en' ? 1 : a[0].localeCompare(b[0])))[0]?.[0] ?? null;
}
