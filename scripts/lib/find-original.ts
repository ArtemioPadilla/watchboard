/**
 * find-original.ts — the outlet's own page behind a Google News link.
 *
 * One citation in five of November and December led to news.google.com
 * instead of the outlet. Those links cannot be opened, so the event was
 * written from the headline, dated by the day of the report and marked "we
 * could not open one of the pages cited", while the article itself answered
 * at the first request (audit h5a 23: Excélsior and ABC News).
 *
 * The link is not decoded (that needs an undocumented Google call, which is
 * the owner's decision). The outlet publishes the same thing itself: the news
 * sitemap its robots.txt declares lists the titles and addresses of the last
 * two days, and a WordPress site answers a search. The headline is looked up
 * there, on the outlet's own host, and accepted only when it is the same
 * headline.
 *
 * `findOriginal` does no I/O of its own: the caller passes `sitemapGetter()`.
 */
import { gunzipSync } from 'node:zlib';
import { decodeEntities } from '../../src/lib/html-entities.js';
import { hostMatches, hostOf, MAJOR_OUTLETS, majorOutletForName, outletBehindGoogleNews } from '../../src/lib/source-tiers';
import { titleSimilarity, titleTokens } from './event-lint';

export type Getter = (url: string) => Promise<{ status: number; text: string }>;
export interface Original { url: string; title?: string; publishedAt?: string }
export interface SitemapEntry { url: string; title?: string; date?: string }

/** Days between the page and the report beyond which they are not the same story. */
export const SAME_STORY_DAYS = 4;
/** Documents read per outlet and look-up: robots.txt, its news sitemaps, the newest children of an index, one search. */
const MAX_SITEMAPS = 6;
const OTHER_SITEMAP = /video|categor|tag|author|image|topic|weather|collection|about|podcast|page-?sitemap|athletic/i;
/** A headline this long, this much alike. "Four killed in Gaza strike" is shorter and proves nothing. */
const MIN_WORDS = 4;
const TITLE_OVERLAP = 0.8;
const SLUG_OVERLAP = 0.75;

/** Reads a sitemap, compressed or not, and keeps it: several events of a night cite the same outlet. */
export function sitemapGetter(timeoutMs = 15_000, maxBytes = 12_000_000): Getter {
  const seen = new Map<string, ReturnType<Getter>>();
  const read: Getter = async (url) => {
    const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; WatchboardBot/1.0; +https://watchboard.dev/methodology/)' }, signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) { await res.body?.cancel(); return { status: res.status, text: '' }; }
    const bytes = Buffer.from(await res.arrayBuffer());
    if (bytes.length > maxBytes) return { status: res.status, text: '' };
    return { status: res.status, text: (bytes[0] === 0x1f && bytes[1] === 0x8b ? gunzipSync(bytes) : bytes).toString('utf8') };
  };
  return (url) => {
    const had = seen.get(url);
    if (had) return had;
    const p = read(url);
    p.catch(() => undefined);
    seen.set(url, p);
    return p;
  };
}

const tag = (block: string, name: string): string | undefined => {
  const m = block.match(new RegExp(`<(?:\\w+:)?${name}>\\s*(?:<!\\[CDATA\\[)?([\\s\\S]*?)(?:\\]\\]>)?\\s*</(?:\\w+:)?${name}>`, 'i'));
  return m ? decodeEntities(m[1]).trim() || undefined : undefined;
};

/** The entries of a sitemap (`<url>`) or the children of an index (`<sitemap>`). */
export function readSitemap(xml: string): { index: boolean; entries: SitemapEntry[] } {
  const index = /<(?:\w+:)?sitemapindex\b/i.test(xml.slice(0, 2_000));
  const entries = [...xml.matchAll(index ? /<sitemap>[\s\S]*?<\/sitemap>/gi : /<url>[\s\S]*?<\/url>/gi)].flatMap(([b]) => {
    const url = tag(b, 'loc');
    return url ? [{ url, title: index ? undefined : tag(b, 'title'), date: tag(b, 'publication_date') ?? tag(b, 'lastmod') }] : [];
  });
  return { index, entries };
}

/** Is it the same headline? By its title when the sitemap gives one, else by the words of the address. */
export function sameHeadline(headline: string, e: SitemapEntry): boolean {
  if (e.title) {
    const s = titleSimilarity(headline, e.title);
    return !s.conflictingQuantities && s.shared >= MIN_WORDS && s.overlap >= TITLE_OVERLAP;
  }
  const words = titleTokens(headline);
  let slug = '';
  try { slug = decodeURIComponent(new URL(e.url).pathname); } catch { return false; }
  const inSlug = titleTokens(slug.replace(/[^\p{L}\d]+/gu, ' '));
  const shared = [...words].filter((w) => inSlug.has(w)).length;
  return shared >= MIN_WORDS + 1 && shared / words.size >= SLUG_OVERLAP;
}

/** The outlet's hosts, from the name on the link ("Haaretz (via Google News)") or a plain one. */
export function hostsOfOutlet(name: string, known: (name: string) => readonly string[] = () => []): readonly string[] {
  const outlet = outletBehindGoogleNews(name) ?? name;
  return majorOutletForName(outlet)?.hosts ?? MAJOR_OUTLETS.find((o) => o.name.toLowerCase() === outlet.toLowerCase())?.hosts ?? known(outlet);
}

export async function findOriginal(headline: string, hosts: readonly string[], get: Getter, opts: { around?: string } = {}): Promise<Original | null> {
  if (titleTokens(headline).size < MIN_WORDS) return null;
  const read = async (url: string): Promise<string> => {
    try { const r = await get(url); return r.status > 0 && r.status < 400 ? r.text : ''; } catch { return ''; }
  };
  const onHost = (url: string): boolean => { const h = hostOf(url); return !!h && hosts.some((d) => hostMatches(h, d)); };
  // The same words come back another week about another day.
  const near = (date?: string): boolean => !opts.around || !date || !Number.isFinite(Date.parse(date)) || Math.abs(Date.parse(date) - Date.parse(opts.around)) <= SAME_STORY_DAYS * 86_400_000;
  for (const host of hosts.slice(0, 2)) {
    const robots = await read(`https://www.${host}/robots.txt`) || await read(`https://${host}/robots.txt`);
    const path = (u: string): string => { try { return new URL(u).pathname; } catch { return ''; } };
    const declared = [...robots.matchAll(/^\s*sitemap:\s*(\S+)/gim)].map((m) => m[1]).filter((u) => onHost(u) && !OTHER_SITEMAP.test(path(u)));
    const isNews = (u: string): boolean => /news|google|latest|recent|today/i.test(path(u));
    const queue = [...declared.filter(isNews), ...declared.filter((u) => !isNews(u))];
    for (let i = 0, done = 0; i < queue.length && done < MAX_SITEMAPS; i++, done++) {
      const { index, entries } = readSitemap(await read(queue[i]));
      if (!index) {
        const hit = entries.find((e) => onHost(e.url) && near(e.date) && sameHeadline(headline, e));
        if (hit) return { url: hit.url, ...(hit.title ? { title: hit.title } : {}), ...(hit.date ? { publishedAt: hit.date } : {}) };
        continue;
      }
      // An index of years of articles: its news children, then the ones that changed last before or on that day.
      const month = opts.around?.slice(0, 7);
      const children = entries.filter((e) => onHost(e.url) && !queue.includes(e.url) && !OTHER_SITEMAP.test(path(e.url)));
      const named = children.filter((e) => month && (e.url.includes(month) || e.url.includes(month.replace('-', '')) || e.url.includes(month.replace('-', '/'))));
      const recent = [...children].sort((a, b) => (b.date ?? '').localeCompare(a.date ?? '')).filter((e) => !!e.date);
      queue.splice(i + 1, 0, ...[...new Set([...children.filter((e) => isNews(e.url)).slice(0, 1), ...named.slice(0, 1), ...recent.slice(0, 1)].map((e) => e.url))]);
    }
    const found = await read(`https://www.${host}/wp-json/wp/v2/posts?per_page=5&_fields=link,title,date_gmt&search=${encodeURIComponent([...titleTokens(headline)].slice(0, 6).join(' '))}`);
    try {
      for (const p of JSON.parse(found) as { link?: string; title?: { rendered?: string }; date_gmt?: string }[]) {
        const e = { url: p.link ?? '', title: decodeEntities(p.title?.rendered ?? '') };
        if (e.url && e.title && onHost(e.url) && near(p.date_gmt) && sameHeadline(headline, e)) return { ...e, ...(p.date_gmt ? { publishedAt: `${p.date_gmt}Z` } : {}) };
      }
    } catch { /* not a WordPress site */ }
  }
  return null;
}
