/**
 * generic-media.ts — pictures that illustrate nothing in particular (pure;
 * I/O in scripts/mark-generic-media.ts).
 *
 * Two kinds, measured on the corpus on 2026-12-20:
 * - A thumbnail used by ≥ GENERIC_MIN_ARTICLES different articles: a
 *   publisher's stock or press photo that its og:image repeats on every
 *   story (Billboard's BTS press photo on 65 events, the NASA meatball on 40,
 *   a Bad Bunny press photo on 24) — 78 thumbnails on 706 events.
 * - A Wikimedia render of an SVG flag, seal, emblem, coat of arms or logo
 *   used as the photo of an event (backfill-wikimedia picked the article's
 *   lead image, which for a country or an institution is its flag or seal).
 * Both are marked `suspect` with suspectReason "generic" (usableMedia()
 * hides them); a reviewed allowlist keeps legitimate reuse.
 */

export const GENERIC_MIN_ARTICLES = 3;
export const GENERIC_REASON = 'generic';

/** Words in a Wikimedia SVG file name that make it a symbol, not a photo. */
const SYMBOL_WORDS = /(?:^|[_\-\s(.])(?:flag|flags|seal|emblem|coat[_\s-]of[_\s-]arms|logo|logotype|insignia|badge|roundel|wordmark|crest|standard[_\s-]of|arms[_\s-]of|escudo|bandera|drapeau|bandeira)(?:$|[_\-\s).,])/i;

/** A comparable form of a picture URL: scheme-less, host lower-case, no www, no fragment. Query kept (CDN renditions differ by it). */
export function pictureKey(raw: string): string {
  try {
    const u = new URL(raw.trim().replace(/&amp;/g, '&'));
    return `${u.hostname.toLowerCase().replace(/^www\./, '')}${u.pathname}${u.search}`;
  } catch {
    return raw.trim();
  }
}

/** The SVG file name inside a Wikimedia render URL, or undefined. */
export function wikimediaSvgName(raw: string): string | undefined {
  try {
    const u = new URL(raw);
    if (u.hostname.toLowerCase() !== 'upload.wikimedia.org') return undefined;
    const m = decodeURIComponent(u.pathname).match(/\/([^/]+\.svg)(?:\/|$)/i);
    return m?.[1];
  } catch {
    return undefined;
  }
}

/** True for a Wikimedia SVG render whose file name says flag/seal/emblem/logo… */
export function isSymbolRender(raw: string): boolean {
  const name = wikimediaSvgName(raw);
  return !!name && SYMBOL_WORDS.test(name.replace(/\.svg$/i, ''));
}

export interface PictureUse {
  /** The picture (thumbnail, or an image item's url). */
  picture: string;
  /** Which article it illustrates: the media item's link when it is not the picture itself, else the event's first source, else the event. */
  article: string;
}

/** The article a media item stands for. */
export function articleKey(item: { url?: string; thumbnail?: string }, picture: string, eventSources: Array<{ url?: string }> | undefined, eventId: string): string {
  if (item.url && pictureKey(item.url) !== pictureKey(picture)) return pictureKey(item.url);
  const src = eventSources?.find((s) => s?.url)?.url;
  return src ? pictureKey(src) : `event:${eventId}`;
}

/** Picture keys used by at least `min` distinct articles. */
export function reusedPictures(uses: readonly PictureUse[], min = GENERIC_MIN_ARTICLES): Map<string, number> {
  const articles = new Map<string, Set<string>>();
  for (const u of uses) {
    const k = pictureKey(u.picture);
    const set = articles.get(k) ?? new Set<string>();
    set.add(u.article);
    articles.set(k, set);
  }
  const out = new Map<string, number>();
  for (const [k, set] of articles) if (set.size >= min) out.set(k, set.size);
  return out;
}

export interface Allowlist {
  /** Picture URLs (any form; compared by pictureKey) whose reuse is legitimate. */
  pictures: string[];
}

export function parseAllowlist(raw: unknown): Set<string> {
  const list = (raw as { pictures?: Array<string | { url?: string }> })?.pictures ?? [];
  return new Set(list.map((p) => (typeof p === 'string' ? p : p?.url ?? '')).filter(Boolean).map(pictureKey));
}

export type GenericDecision = 'mark' | 'clear' | 'keep';

/**
 * What to do with one item: mark it generic, clear a "generic" mark that no
 * longer applies (allowlisted, or no longer reused), or leave it. A suspect
 * flag set for another reason is never touched.
 */
export function genericDecision(
  item: { suspect?: boolean; suspectReason?: string },
  picture: string,
  reused: ReadonlyMap<string, number>,
  allow: ReadonlySet<string>,
): GenericDecision {
  const key = pictureKey(picture);
  const generic = !allow.has(key) && (reused.has(key) || isSymbolRender(picture));
  const markedGeneric = item.suspect === true && item.suspectReason === GENERIC_REASON;
  if (generic) return item.suspect === true ? 'keep' : 'mark';
  return markedGeneric ? 'clear' : 'keep';
}
