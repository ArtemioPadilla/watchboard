/**
 * Photos for the year recap. The video stays published, so only freely
 * licensed ones, from Wikimedia Commons, with author and licence on screen.
 * The search is by rule; which photo really shows the story is judged by a
 * session that looks at them (recap-prompt.ts), and no photo is an answer: the
 * map tells the story alone. Pure.
 */
import { cleanText } from '../../../scripts/lib/source-text.js';

export interface FreePhoto {
  title: string;
  description: string;
  author: string;
  licence: string;
  /** The year it was taken, when the file says it. */
  year?: string;
  width: number;
  height: number;
  /** A thumbnail's address; another width is the same address with another number. */
  thumb: string;
}

const LICENCE = /^(?:CC0(?: 1\.0)?|Public domain|CC BY(?:-SA)? [1-4]\.\d(?: [a-z]{2,4}| igo)?)$/i;
/** Drawings, scans and documents that a search for a news subject also brings. */
const NOT_A_PHOTO = /\.(?:svg|gif|pdf|djvu|tiff?|webp|png)$|\b(?:map|logo|diagram|chart|graph|flag|coat of arms|poster|cover|screenshot|stamp|signature|infographic|icon)\b/i;
export const MIN_WIDTH = 1000;
export const SHEET = 8;

type Page = { index?: number; title?: string; imageinfo?: { width?: number; height?: number; thumburl?: string; extmetadata?: Record<string, { value?: unknown } | undefined> }[] };

export const searchUrl = (query: string): string => `https://commons.wikimedia.org/w/api.php?${new URLSearchParams({
  action: 'query', format: 'json', formatversion: '2', maxlag: '5', generator: 'search', gsrsearch: `${query} filetype:bitmap filew:>${MIN_WIDTH - 1}`, gsrnamespace: '6', gsrlimit: '30',
  prop: 'imageinfo', iiprop: 'url|size|extmetadata', iiurlwidth: '500', iiextmetadatafilter: 'LicenseShortName|Artist|DateTimeOriginal|ImageDescription',
})}`;

/** The photos of an answer we may publish, in the order the search gave them. */
export function usable(json: unknown): FreePhoto[] {
  const pages = ((json as { query?: { pages?: Page[] } })?.query?.pages ?? []).slice().sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
  return pages.flatMap((p) => {
    const i = p.imageinfo?.[0];
    const meta = (k: string) => cleanText(String(i?.extmetadata?.[k]?.value ?? '').replace(/<[^>]+>/g, ' '));
    const licence = meta('LicenseShortName');
    const author = meta('Artist').replace(/\s*\((?:talk|contribs|discuter|Diskussion)[^)]*\)/gi, '').replace(/^(?:Photo(?:graph)? by|Foto:|User:)\s*/i, '');
    const title = (p.title ?? '').replace(/^File:/, '');
    const free = /^(?:CC0|Public domain)/i.test(licence);
    if (!i?.thumburl || !i.width || !i.height || i.width < MIN_WIDTH || !LICENCE.test(licence) || NOT_A_PHOTO.test(title)) return [];
    // A CC BY photo without a name to credit cannot be used.
    if (!author && !free) return [];
    const ratio = i.width / i.height;
    if (ratio < 0.55 || ratio > 2.6) return [];
    const year = meta('DateTimeOriginal').match(/\b(?:19|20)\d\d\b/)?.[0];
    return [{ title: title.slice(0, 120), description: meta('ImageDescription').slice(0, 200), author: author || 'Wikimedia Commons', licence, ...(year ? { year } : {}), width: i.width, height: i.height, thumb: i.thumburl.split('?')[0] }];
  });
}

/** The strip of a landscape photo around the height the session gave, a little taller than the band: it moves slowly. */
export function strip(width: number, height: number, y: unknown): { left: number; top: number; width: number; height: number } {
  const h = Math.min(height, Math.round(width / 2.5));
  const at = typeof y === 'number' && y >= 0 && y <= 100 ? y / 100 : 0.45;
  return { left: 0, top: Math.round(Math.max(0, Math.min(height - h, height * at - h / 2))), width, height: h };
}

export const atWidth = (thumb: string, width: number): string => thumb.replace(/\/\d+px-/, `/${width}px-`);

/** At 20 px on a band of 950 px, this many characters. */
export const CREDIT_MAX = 74;

/** "Sirocco the kakapo · Photo: NZ DOC, 2012 · CC BY 2.0": the year says by itself that it is not of the day. */
export function credit(p: FreePhoto, caption: string, lang: 'en' | 'es'): string {
  const licence = /^public domain/i.test(p.licence) ? (lang === 'es' ? 'dominio público' : 'public domain') : p.licence;
  const tail = (who: string) => `${lang === 'es' ? 'Foto' : 'Photo'}: ${who}${p.year ? `, ${p.year}` : ''} · ${licence}`;
  const room = CREDIT_MAX - tail('').length;
  const who = p.author.length <= Math.max(16, room - 14) ? p.author : `${p.author.slice(0, Math.max(16, room - 14)).replace(/[\s,;·(]+\S*$/, '')}…`;
  const line = `${caption.trim()} · ${tail(who)}`;
  return caption.trim() && line.length <= CREDIT_MAX ? line : tail(who);
}
