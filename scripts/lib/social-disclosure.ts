/**
 * social-disclosure.ts — the AI label on social-queue posts (review item
 * E6-01, decision D4(a)), "where length allows".
 *
 * The queue's posts are drafted by a model and judged by a model, so they
 * carry the short label line from src/lib/ai-disclosure.ts:
 * "AI-generated summary · watchboard.dev/methodology".
 *
 *  - Bluesky (300 graphemes): the label is reserved before the description is
 *    fitted, so a long post loses description, never the label
 *    (bluesky-post.ts `formatBlueskyPost`). Threads get it on the last post
 *    when it fits.
 *  - X (280 characters, every URL weighs 23): the label without its link
 *    (`xLabelLine`; X builds the card from a link in the text). The model writes to the limit
 *    and the text is not ours to cut, so the label is added only when the
 *    whole post still fits (`withXLabel`).
 *
 * Pure.
 */
import { hasDisclosure, shortDisclosureLabel, shortDisclosureLine } from '../../src/lib/ai-disclosure.js';

export const X_MAX_CHARS = 280;
/** X counts every link as 23 characters (t.co), whatever its length. */
export const X_URL_WEIGHT = 23;

const URL_RE = /\bhttps?:\/\/\S+|\b(?:[a-z0-9-]+\.)+(?:com|dev|org|net|io|app|social)(?:\/\S*)?/gi;

/**
 * X's weighted length, close enough to twitter-text for the decision we make:
 * an http(s) link weighs 23; a bare domain ("watchboard.dev/methodology")
 * weighs 23 if X links it and its own length if not, so the larger of the two
 * is counted; everything else counts code points.
 */
export function xLength(text: string): number {
  let len = 0;
  let last = 0;
  for (const m of text.matchAll(URL_RE)) {
    const url = m[0];
    const weight = /^https?:\/\//i.test(url) ? X_URL_WEIGHT : Math.max(X_URL_WEIGHT, [...url].length);
    len += [...text.slice(last, m.index)].length + weight;
    last = (m.index ?? 0) + url.length;
  }
  return len + [...text.slice(last)].length;
}

export function labelLine(lang: string | undefined): string {
  return shortDisclosureLine({ locale: lang });
}

/**
 * The label on X: "AI-generated summary", without the methodology link. X
 * builds its card from a link in the text, and with the label's
 * watchboard.dev/methodology in every post every card was the methodology
 * page, not the event (2026-12-17). The event page the post links to shows
 * the full label and links the methodology.
 */
export function xLabelLine(lang: string | undefined): string {
  return shortDisclosureLabel('ai', lang);
}

/**
 * Composes a single X post: body, label (when it fits), link, hashtags.
 * Without room for the label the post is exactly what it was before.
 */
export function composeXPost(parts: { text: string; link: string; tags: string; lang?: string }): string {
  const { text, link, tags, lang } = parts;
  const plain = `${text}\n\n${link}${tags ? `\n\n${tags}` : ''}`;
  if (hasDisclosure(text)) return plain;
  const labelled = `${text}\n${xLabelLine(lang)}\n\n${link}${tags ? `\n\n${tags}` : ''}`;
  return xLength(labelled) <= X_MAX_CHARS ? labelled : plain;
}

/** Appends the label to the last post of an X thread when it still fits. */
export function withXLabel(text: string, lang?: string): string {
  if (hasDisclosure(text)) return text;
  const labelled = `${text}\n${xLabelLine(lang)}`;
  return xLength(labelled) <= X_MAX_CHARS ? labelled : text;
}

const segmenter = new Intl.Segmenter('en', { granularity: 'grapheme' });
export const graphemes = (s: string): number => [...segmenter.segment(s)].length;

/** Appends the label as a last line when the post stays within `max` graphemes. */
export function withBlueskyLabel(text: string, lang?: string, max = 300): string {
  if (hasDisclosure(text)) return text;
  const labelled = `${text}\n${labelLine(lang)}`;
  return graphemes(labelled) <= max ? labelled : text;
}
