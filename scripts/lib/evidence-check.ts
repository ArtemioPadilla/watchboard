/**
 * evidence-check.ts — does the page say what the row says it says? (plan 0.2)
 *
 * Pure text rules for scripts/settle-evidence.ts. A quotation passes when its
 * words are on the page, in order and in the page's own language, and the
 * page names the speaker. A curve passes when each of its values is on the
 * page and the last one is the figure the card shows. "Close enough" is not a
 * quotation: a paraphrase or a translation fails, and is not shown.
 */
import { cleanText } from './source-text';

/** Lower case, no accents, no punctuation, single spaces: "L'État, c’est moi" → "l etat c est moi". */
export function plainWords(s: string): string {
  return cleanText(s)
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** Every visible word of a page, plus its JSON-LD (some sites print the article only there). */
export function pageText(html: string): string {
  const ld = [...html.matchAll(/<script\b[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)]
    .map((m) => m[1].replace(/\\u([0-9a-f]{4})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))).replace(/\\["/nrt]/g, ' '))
    .join(' ');
  const visible = html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|template|svg)\b[\s\S]*?<\/\1>/gi, ' ')
    // Inline tags do not break a word: "<b>W</b>e" is "We".
    .replace(/<\/?(?:a|abbr|b|cite|em|i|mark|q|small|span|strong|sub|sup|u|wbr)\b[^>]*>/gi, '')
    .replace(/<[^>]+>/g, ' ');
  return cleanText(`${visible} ${ld.replace(/<[^>]+>/g, ' ')}`);
}

/** Fewer words than this are on every page about the subject. */
export const MIN_QUOTE_WORDS = 5;

/** The literal stretches of a quotation: "[…]", "…", "..." and "[added]" cut it. */
export function quoteSegments(quote: string): string[] {
  return quote
    .split(/\[[^\]]*\]|…|\.{3,}/)
    .map(plainWords)
    .filter(Boolean);
}

export type Verdict = { ok: true } | { ok: false; reason: string };
const no = (reason: string): Verdict => ({ ok: false, reason });

/** Words of a name that identify a person: no titles, no particles. */
function nameWords(name: string): string[] {
  const skip = new Set(['al', 'el', 'la', 'de', 'di', 'da', 'president', 'minister', 'prime', 'general', 'secretary', 'senator', 'spokesperson', 'spokesman', 'judge', 'king', 'pope', 'the', 'and', 'von', 'van', 'der', 'los', 'las', 'del', 'bin', 'dr', 'sir']);
  return plainWords(name.replace(/\([^)]*\)/g, ' ')).split(' ').filter((w) => w.length >= 2 && !skip.has(w));
}

export function checkQuote(quote: string, speaker: string, page: string): Verdict {
  const parts = quoteSegments(quote);
  const words = parts.join(' ').split(' ').filter(Boolean).length;
  if (words < MIN_QUOTE_WORDS) return no(`only ${words} literal word(s)`);
  const text = ` ${plainWords(page)} `;
  let from = 0;
  for (const p of parts) {
    const at = text.indexOf(` ${p} `, from);
    if (at < 0) return no(`the page does not say "${p.split(' ').slice(0, 8).join(' ')}"`);
    from = at + p.length + 1;
  }
  const names = nameWords(speaker);
  if (names.length && !names.some((w) => text.includes(` ${w} `))) return no('the page does not name the speaker');
  return { ok: true };
}

/** First figure of "$1.2 trillion (Q3)" → 1.2; null when there is none. */
function leading(value: string): number | null {
  const m = /-?\d[\d,]*(?:\.\d+)?/.exec(value.replace(/[−–](?=\d)/, '-'));
  const n = m ? Number(m[0].replace(/,/g, '')) : NaN;
  return Number.isFinite(n) ? n : null;
}

export function checkSeries(series: ReadonlyArray<{ value: number }>, cardValue: string, page: string): Verdict {
  const shown = leading(cardValue);
  const last = series[series.length - 1].value;
  if (shown === null) return no('the card shows no figure');
  if (Math.abs(shown - last) > Math.max(Math.abs(shown), Math.abs(last)) * 0.005) return no(`the curve ends at ${last}, the card says ${cardValue}`);
  const onPage = new Set([...page.matchAll(/(?<![\d.])[-−]?\d[\d,]*(?:\.\d+)?/g)].map((m) => Math.abs(Number(m[0].replace(/[,−]/g, '')))));
  const missing = series.filter((p) => !onPage.has(Math.abs(p.value)));
  return missing.length ? no(`${missing.length} of ${series.length} values are not on the page (first: ${missing[0].value})`) : { ok: true };
}
