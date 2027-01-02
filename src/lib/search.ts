/**
 * search.ts — how the search page asks Pagefind and reads its answers. Pure:
 * the index comes in as an argument, so a test can bring one of its own.
 *
 * Pagefind never says "nothing": a word it does not know is cut short until
 * something starts like it ("flibbertigibbet" gave 364 pages with "flies"),
 * and whether it does so depends on what was typed before. So each word is
 * asked for by itself, in quotes, which only finds the word (in any of its
 * endings), and a query with a word nobody uses has no results.
 */
import { fold, queryWords, said, words } from './match';
import type { FacetKey } from './search-facets';

export const FACETS: readonly FacetKey[] = ['topic', 'type', 'entity', 'tracker', 'period'];
export type Chosen = Partial<Record<FacetKey, string>>;
export type SearchSort = 'relevance' | 'newest';
export interface SearchState { q: string; chosen: Chosen; sort: SearchSort }

/** `?q=ormuz&topic=Economía`: what a reader finds again on coming back from a result. */
export function readState(search: string): SearchState {
  const p = new URLSearchParams(search);
  return {
    q: p.get('q') ?? '',
    chosen: Object.fromEntries(FACETS.flatMap((k) => (p.get(k) ? [[k, p.get(k)!]] : []))),
    sort: p.get('sort') === 'newest' ? 'newest' : 'relevance',
  };
}

export function stateUrl({ q, chosen, sort }: SearchState, pathname: string): string {
  const p = new URLSearchParams();
  if (q.trim()) p.set('q', q);
  for (const k of FACETS) if (chosen[k]) p.set(k, chosen[k]!);
  if (sort === 'newest') p.set('sort', 'newest');
  const s = p.toString();
  return s ? `${pathname}?${s}` : pathname;
}

/** Newest event or edition first; a page with no day stays after those that have one, in the order it arrived. */
export function newestFirst<T extends { day?: string }>(rows: readonly T[]): T[] {
  return rows.map((row, i) => ({ row, i })).sort((a, b) => {
    if (a.row.day && b.row.day && a.row.day !== b.row.day) return a.row.day < b.row.day ? 1 : -1;
    if (a.row.day && !b.row.day) return -1;
    if (!a.row.day && b.row.day) return 1;
    return a.i - b.i;
  }).map((x) => x.row);
}

export interface PageData { url: string; excerpt: string; /** All its text. */ content?: string; meta: { title?: string }; sub_results?: { title: string; url: string; excerpt: string }[] }
export interface Hit { id: string; score: number; data: () => Promise<PageData> }
type Counts = Record<string, Record<string, number>>;
export interface SearchIndex {
  search(term: string | null, o?: { filters?: Record<string, string> }): Promise<{ results: Hit[]; totalFilters?: Counts }>;
}
export interface Found {
  hits: Hit[];
  /** Filter name → the values these pages have. */
  values: Record<string, string[]>;
  /** Words no page has, folded. */
  unknown: string[];
  /** What the index took them for: what the reader may have meant. */
  near: string[];
}

const MARK = /<mark>(.*?)<\/mark>/g;
const marked = (html: string): string[] => [...html.matchAll(MARK)].flatMap((m) => plain(m[1]).match(/[\p{L}\p{M}\p{N}]+/gu) ?? []);

/** Whether a page has the word, or one it begins ("zelen", halfway through typing). */
async function known(index: SearchIndex, word: string): Promise<{ yes: boolean; near: string[] }> {
  if ((await index.search(`"${word}"`)).results.length) return { yes: true, near: [] };
  const loose = await Promise.all((await index.search(word)).results.slice(0, 3).map((r) => r.data()));
  const near = loose.flatMap((d) => marked(d.excerpt));
  return { yes: near.some((w) => fold(w).startsWith(fold(word))), near };
}

/** `others`: other ways to say the whole query (the names of the person it names), searched too. */
export async function findPages(index: SearchIndex, query: string, filters: Record<string, string>, others: readonly string[] = []): Promise<Found> {
  const exact = /^\s*".+"\s*$/.test(query);
  const terms = said(query);
  const out: Found = { hits: [], values: {}, unknown: [], near: [] };
  if (!exact) for (const w of new Set(terms)) {
    const k = await known(index, w);
    if (!k.yes) { out.unknown.push(fold(w)); out.near.push(...k.near); }
  }
  const asked = [...(out.unknown.length ? [] : [exact ? query : terms.join(' ') || null]), ...others];
  const seen = new Set<string>();
  for (const r of await Promise.all(asked.map((q) => index.search(q, { filters })))) {
    out.hits.push(...r.results.filter((h) => !seen.has(h.id) && seen.add(h.id)));
    for (const [name, counts] of Object.entries(r.totalFilters ?? {})) {
      out.values[name] = [...new Set([...(out.values[name] ?? []), ...Object.keys(counts).filter((v) => counts[v] > 0)])];
    }
  }
  return out;
}

const ENTITIES: Record<string, string> = { '&lt;': '<', '&gt;': '>', '&amp;': '&', '&quot;': '"', '&#39;': "'", '&#x27;': "'" };
const plain = (html: string): string => html.replace(/<[^>]*>/g, '').replace(/&(lt|gt|amp|quot|#39|#x27);/g, (e) => ENTITIES[e]);

/** An excerpt as text, with the words found apart, so that no HTML of a page is ever written into ours. */
export function excerptParts(html: string): { text: string; found?: true }[] {
  return html.split(/(<mark>.*?<\/mark>)/).filter(Boolean).map((p) => (p.startsWith('<mark>') ? { text: plain(p), found: true as const } : { text: plain(p) }));
}

/** The beginning two forms of a word share: "muertos" and "muerte", "deportados" and "deportación"; not "cáncer" and "canciller". */
function sameWord(asked: string, found: string): boolean {
  if (asked.startsWith(found) && asked.length - found.length <= 2) return true;
  const need = asked.length <= 4 ? asked.length - (asked.length === 4 ? 1 : 0) : asked.length <= 6 ? asked.length - 1 : asked.length - 3;
  return found.startsWith(asked.slice(0, need));
}

/**
 * Whether a page says every word asked for, or a form of it. The index cuts
 * words to a stem: "cáncer" is "canc" to it, and the first news of a search
 * for it was a call between two "cancilleres" (31 Dec 2026).
 */
export function saysIt(query: string, d: Pick<PageData, 'content' | 'excerpt' | 'meta'>): boolean {
  if (!d.content) return true;
  const has = [...new Set(words(`${d.meta.title ?? ''} ${d.content}`))];
  return queryWords(query).every((w) => has.some((x) => sameWord(w, x)));
}

export interface PageKind { kind: 'topic' | 'event' | 'entity' | 'edition' | 'page'; topic?: string; day?: string }

/** What an address is of: `/es/gaza-war/events/2026-12-19-x/` → an event of gaza-war, of that day. */
export function pageKind(url: string, base: string, topics: ReadonlySet<string>): PageKind {
  const segs = url.replace(/[?#].*$/, '').slice(base.length - 1).split('/').filter(Boolean);
  if (/^(es|fr|pt)$/.test(segs[0] ?? '')) segs.shift();
  const [a, b, c] = segs;
  if (a === 'entity' && b) return { kind: 'entity' };
  if ((a === 'today' || a === 'hoy') && /^\d{4}-/.test(b ?? '')) return { kind: 'edition', day: b };
  if (!topics.has(a)) return { kind: 'page' };
  if (b === 'events' && c) return { kind: 'event', topic: a, day: c.slice(0, 10) };
  return b ? { kind: 'page', topic: a } : { kind: 'topic', topic: a };
}

/** An edition holds five stories: the result is the one that says it, not the day. */
export function shownPage(d: PageData, kind: PageKind): { title: string; url: string; excerpt: string } {
  const story = kind.kind === 'edition' ? d.sub_results?.find((s) => s.url.includes('#') && s.excerpt.includes('<mark>')) : undefined;
  if (story) return story;
  // A figure of the economy has its own place, often in a fold: "Bitcoin" opened the page of markets on the Fed.
  const card = kind.kind === 'topic' ? d.sub_results?.find((s) => s.url.includes('#sec-econ-') && marked(s.excerpt).some((m) => words(s.title).includes(fold(m)))) : undefined;
  return card ? { ...card, title: `${d.meta.title ?? ''}: ${card.title}`.replace(/^: /, '') } : { title: d.meta.title ?? d.url, url: d.url, excerpt: d.excerpt };
}
