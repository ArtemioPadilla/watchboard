/**
 * not-found.ts — what the 404 page does in the browser. GitHub Pages serves
 * one file for every unknown address, and no server moves a reader to another,
 * so only here is it known which one it was. In order: an address of ours
 * written in another language (`/hoy/`, `/es/today/`, `/es/ukraine/about/`)
 * leads to its page; an event without a page in Spanish offers its English
 * one; the rest offers the topic most like it. The page speaks the language
 * of the address.
 */
import { localePrefix, type Locale } from '../i18n/locales';
import { fromLocalePath, localeOfPath, toLocalePath } from './localized-paths';
import { fold, rank } from './match';
import { loadTopicNames, topicHref, topicLabel, topicMeant, type TopicNames } from './topic-names';

/** Words a reader would try in Spanish for a page whose address stayed in English: `/es/buscar/` is `/es/search/`. */
const SPANISH_WORDS: Readonly<Record<string, string>> = {
  buscar: 'search', busqueda: 'search', buscador: 'search', red: 'graph', grafo: 'graph', personas: 'entity', nombres: 'entity',
  cobertura: 'coverage', correcciones: 'corrections', metodologia: 'methodology', boletin: 'newsletter', fuentes: 'sources', estado: 'metrics', votar: 'vote',
};

export interface MissingEvent { topic: string; english: string }

const withSlash = (base: string): string => (base.endsWith('/') ? base : `${base}/`);

/** `/es/{topic}/events/{slug}/` → the topic's page in Spanish and the event's in English. */
export function missingSpanishEvent(pathname: string, basePath = '/'): MissingEvent | null {
  const base = withSlash(basePath);
  if (!pathname.startsWith(base)) return null;
  const m = pathname.slice(base.length).match(/^es\/([a-z0-9-]+)\/events\/(\d{4}-\d{2}-\d{2}-[a-z0-9-]+)\/?$/);
  return m && { topic: `${base}es/${m[1]}/`, english: `${base}${m[1]}/events/${m[2]}/` };
}

/** The language of an address: that of its first segment, or of the word it starts with (`/hoy/`, `/carte/`). */
export function addressLanguage(pathname: string, basePath = '/'): 'es' | 'fr' | 'pt' | null {
  const base = withSlash(basePath);
  if (!pathname.startsWith(base)) return null;
  const first = pathname.slice(base.length).split('/')[0];
  return first === 'es' || first === 'fr' || first === 'pt' ? first : localeOfPath(`/${first}/`);
}

/**
 * Where an address that is not one may have wanted to go, the likeliest first.
 * Whoever calls asks each whether it is there: `/es/spacex/` gives `/spacex/`,
 * and there is none.
 */
export function addressesLike(pathname: string, basePath = '/'): string[] {
  const base = withSlash(basePath);
  const word = pathname.slice(base.length).replace(/^es\//, '').replace(/\/$/, '');
  const meant = Object.hasOwn(SPANISH_WORDS, word) ? SPANISH_WORDS[word] : undefined;
  if (meant) return [`${base}es/${meant}/`, `${base}${meant}/`];
  const locale = addressLanguage(pathname, basePath);
  if (!locale || missingSpanishEvent(pathname, basePath)) return [];
  let path = `/${pathname.slice(base.length).replace(/^(es|fr|pt)(\/|$)/, '')}`;
  if (!path.endsWith('/')) path += '/';
  const english = fromLocalePath(path, locale);
  const at = (l: Locale): string => `${base}${localePrefix(l)}${toLocalePath(english, l).slice(1)}`;
  // The address itself is where the reader is already.
  return [...new Set([at(locale), at('en')])].filter((x) => x !== (pathname.endsWith('/') ? pathname : `${pathname}/`));
}

/** What the address says, as words to look for: `/es/guerra-ucrania/x/` → "guerra ucrania". */
export function addressWords(pathname: string, basePath = '/'): string {
  const segs = pathname.slice(withSlash(basePath).length).split('/').filter(Boolean);
  if (/^(es|fr|pt)$/.test(segs[0] ?? '')) segs.shift();
  let word = segs[0] ?? '';
  try { word = decodeURIComponent(word); } catch { /* as it came */ }
  return word.replace(/\.html?$/, '').replace(/[-_+]+/g, ' ').trim();
}

/** The topic an address was written for: "ice" → ICE, "ukrane" → Ukraine. */
export function topicLike(said: string, topics: readonly TopicNames[]): TopicNames | undefined {
  const find = (q: string) => rank(topics, q, (t) => t)[0]?.item;
  const better = said && !find(said) ? topicMeant(said, topics) : undefined;
  return said ? find(better ?? said) : undefined;
}

/** `/es/ice/`: an address that is a topic's whole name and nothing else is that topic's. Two called the same: neither. */
export function topicNamed(pathname: string, basePath: string, topics: readonly TopicNames[]): TopicNames | undefined {
  const segs = pathname.slice(withSlash(basePath).length).split('/').filter(Boolean).filter((s, i) => i > 0 || !/^(es|fr|pt)$/.test(s));
  if (segs.length !== 1) return undefined;
  const name = fold(addressWords(pathname, basePath));
  const own = topics.filter((t) => t.names.some((n) => fold(n) === name));
  return own.length === 1 ? own[0] : undefined;
}

export async function installNotFound(doc: Document, win: Window, basePath: string): Promise<void> {
  const { pathname } = win.location;
  const lang = addressLanguage(pathname, basePath) ?? 'en';
  doc.documentElement.lang = lang;
  for (const el of doc.querySelectorAll<HTMLElement>('[data-missing-lang]')) el.hidden = el.dataset.missingLang !== lang;
  const own = doc.querySelector<HTMLElement>(`main [data-missing-lang="${lang}"]`);
  if (!own) return;
  doc.title = `${own.querySelector('h1')?.textContent} — Watchboard`;
  const there = (url: string): Promise<boolean> => win.fetch(url, { method: 'HEAD' }).then((r) => r.ok, () => false);

  for (const url of addressesLike(pathname, basePath)) {
    if (await there(url)) { win.location.replace(url + win.location.search + win.location.hash); return; }
  }

  const event = missingSpanishEvent(pathname, basePath);
  const box = doc.querySelector<HTMLElement>('[data-missing-event]');
  // The event may be gone in both languages: offer the English page only once it answers.
  if (event && box && await there(event.english)) {
    box.querySelector<HTMLAnchorElement>('[data-english]')!.href = event.english;
    box.querySelector<HTMLAnchorElement>('[data-topic]')!.href = event.topic;
    box.hidden = false;
    own.hidden = true;
    return;
  }

  const said = addressWords(pathname, basePath);
  own.querySelector<HTMLInputElement>('input[name=q]')!.value = said;
  const topics = await loadTopicNames(withSlash(basePath));
  const named = topicNamed(pathname, basePath, topics);
  if (named) {
    const url = topicHref(named.slug, lang, withSlash(basePath));
    if (url !== pathname && await there(url)) { win.location.replace(url + win.location.search + win.location.hash); return; }
  }
  const topic = topicLike(said, topics);
  const offer = own.querySelector<HTMLElement>('[data-missing-topic]');
  const link = offer?.querySelector('a');
  if (!topic || !offer || !link) return;
  link.href = topicHref(topic.slug, lang, withSlash(basePath));
  link.textContent = [topic.icon, topicLabel(topic, lang)].filter(Boolean).join(' ');
  offer.hidden = false;
}
