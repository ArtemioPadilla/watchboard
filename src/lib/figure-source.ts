/**
 * figure-source.ts — the page a figure comes from, as a reader sees it.
 *
 * Until 2026-12-24 a figure kept only the name of its source ("Gaza medical
 * sources via WAFA"), so none of 1,655 could be checked in one press. Now a
 * row carries `sourceUrl`, and one without it says so.
 *
 * Pure: no I/O.
 */
import { registrableDomain } from './event-verification';
import { hostOf, majorOutletForHost } from './source-tiers';

const GENERIC = new Set(['www', 'gob', 'gov', 'gouv', 'go', 'com', 'co', 'org', 'net', 'int', 'edu', 'ac', 'news', 'data', 'press', 'web', 'home', 'english', 'en', 'es']);
const SMALL = new Set(['of', 'the', 'and', 'for', 'de', 'la', 'del', 'y', 'on', 'in']);
const wordsOf = (s: string): string[] => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/**
 * Is `url` a page of somebody `text` names? By the outlet's known names, or
 * by its address: "WAFA" and wafa.ps, "Bureau of Labor Statistics" and
 * bls.gov, "UN OCHA" and ochaopt.org, "SEDENA" and gob.mx/sedena.
 */
export function isPublisherNamed(url: string, text: string): boolean {
  const host = hostOf(url);
  if (!host || !text) return false;
  const words = wordsOf(text);
  const flat = ` ${words.join(' ')} `;
  const outlet = majorOutletForHost(host);
  if (outlet) return [outlet.name, ...outlet.aliases].some((a) => flat.includes(` ${wordsOf(a).join(' ')} `));
  const own = registrableDomain(host).split('.')[0];
  const labels = [...new Set([own, ...host.split('.').slice(0, -1)])].filter((l) => !GENERIC.has(l));
  if (GENERIC.has(own)) labels.push(...new URL(url).pathname.split('/').filter(Boolean).slice(0, 1).map((s) => s.toLowerCase()));
  const capitals = text.split(/[^\p{L}\p{N}.\s'-]+/u).map((part) => part.split(/\s+/).filter((w) => w && !SMALL.has(w.toLowerCase())));
  return labels.some((raw) => {
    const label = raw.replace(/[^a-z0-9]/g, '');
    if (label.length < 2) return false;
    if (words.includes(label)) return true;
    // "United States Geological Survey" → usgs; any run of capitalised words.
    if (label.length >= 3 && capitals.some((run) => run.map((w) => (/^\p{Lu}/u.test(w) ? w[0].toLowerCase() : ' ')).join('').includes(label))) return true;
    return words.some((w, i) => {
      if (w.length >= 4 && !SMALL.has(w) && !GENERIC.has(w) && label.startsWith(w) && label.length <= w.length + 4) return true;
      for (let n = 2, joined = w; n <= 4 && i + n <= words.length; n++) {
        joined += words[i + n - 1];
        if (joined.length >= 6 && (label.startsWith(joined) || (joined.startsWith(label) && label.length >= 6))) return true;
      }
      return false;
    });
  });
}

/** Characters of a source line shown before it is cut; the whole of it is in the figure's notes. */
const NAME_LEAD = 90;

export interface FigureSource {
  name: string;
  /** The whole line, when `name` is only its start. */
  full?: string;
  url?: string;
  /** Whose page the link opens, when the line names somebody else. */
  site?: string;
}

export function figureSource(row: { source: string; sourceUrl?: string }): FigureSource | undefined {
  const full = row.source.trim();
  if (!full && !row.sourceUrl) return undefined;
  const name = full.length <= NAME_LEAD * 1.2 ? full : `${full.slice(0, NAME_LEAD).replace(/\s+\S*$/, '').replace(/[,;:/\s–—(-]+$/, '')}…`;
  const site = row.sourceUrl ? hostOf(row.sourceUrl) ?? undefined : undefined;
  return {
    name: name || site!,
    ...(name !== full ? { full } : {}),
    ...(row.sourceUrl ? { url: row.sourceUrl } : {}),
    ...(site && full && !isPublisherNamed(row.sourceUrl!, full) ? { site } : {}),
  };
}

const ENGLISH = /\b(?:the|of|and|via|as of|at the end|says?|figures?|counts?|estimates?|ministry|department|bureau|report(?:s|ed)?|update|data|statement|council|survey|release|to|from|in|by|since|through|about)\b/i;
/** 'en' when a source line says something in English and not only a name and a date: a Spanish voice read "UN's DiCarlo to Security Council" as Spanish. */
export const sourceLineLang = (text: string): 'en' | undefined => (ENGLISH.test(text) || /'s\b/.test(text) ? 'en' : undefined);
