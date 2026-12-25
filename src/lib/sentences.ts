/**
 * sentences.ts — where a sentence ends, in English and Spanish. Alone in its
 * file because the maps and the chapters use it in the browser. Pure.
 */

/** Abbreviations a sentence does not end at ("U.S. Army", "Gen. Smith", "Dec. 5", "Gustavo A. Madero"). */
const ABBREV = /(?:\b[A-Z]\.){2,}$|\b\p{Lu}\p{Ll}+ \p{Lu}\.$|\b(?:Mr|Mrs|Ms|Dr|Gen|Lt|Col|Maj|Sgt|Capt|Def|Sec|Gov|Sen|Rep|Rev|St|No|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec|vs|approx|est|Inc|Ltd|Co|Jr|Sr|EE|UU|Bs|Vol|incl|v)\.$/u;

/** Split prose into sentences, keeping each sentence's own text. */
export function splitSentences(text: string): string[] {
  const out: string[] = [];
  const re = /[.!?](?=["'”’»)]?\s+(?=["'“«(¿¡]*[\p{Lu}0-9]))/gu;
  let start = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const end = m.index + 1;
    const piece = text.slice(start, end);
    if (ABBREV.test(piece)) continue;
    // Closing quote or bracket belongs to the sentence.
    let close = end;
    while (close < text.length && /["'”’»)]/.test(text[close])) close++;
    out.push(text.slice(start, close).trim());
    start = close;
  }
  const rest = text.slice(start).trim();
  if (rest) out.push(rest);
  return out.filter(Boolean);
}
