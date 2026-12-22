/**
 * topics-page.ts — `/topics/` and `/es/temas/` (plan 1.4): every topic the site
 * follows, as a list. Until then the only way to see them was the panel beside
 * the globe on the home page. Pure: the page passes the rows in.
 */
import type { Locale } from '../i18n/translations';

export interface TopicRow {
  slug: string;
  name: string;
  icon?: string;
  href: string;
  domain: string;
  /** What it says today, in the page's language when there is one. */
  headline?: { text: string; lang?: 'en' };
  /** ISO day of the last update. */
  updated: string;
  state: 'live' | 'paused' | 'closed' | 'archived';
  /** Activity index, 0–100. */
  activity: number;
}

export interface TopicGroup { id: string; rows: TopicRow[] }

/** The order of the live groups. A domain not listed here goes after them, by name. */
const DOMAIN_ORDER = ['conflict', 'governance', 'disaster', 'security', 'human-rights', 'economy', 'science', 'space', 'culture', 'history'];

export function topicState(t: { status: string; temporal?: string; frozen?: unknown; endDate?: string }, today: string): TopicRow['state'] {
  if (t.status === 'archived') return 'archived';
  if (t.temporal === 'historical' || (t.endDate && t.endDate < today)) return 'closed';
  return t.frozen ? 'paused' : 'live';
}

/** Live topics by domain, the busiest first; then the closed stories and the archive. No empty group. */
export function topicGroups(rows: readonly TopicRow[], locale: Locale): TopicGroup[] {
  const byActivity = (a: TopicRow, b: TopicRow): number => b.activity - a.activity || b.updated.localeCompare(a.updated) || a.name.localeCompare(b.name, locale);
  const byName = (a: TopicRow, b: TopicRow): number => a.name.localeCompare(b.name, locale);
  const open = rows.filter((r) => r.state === 'live' || r.state === 'paused');
  const domains = [...new Set(open.map((r) => r.domain))].sort((a, b) => {
    const [x, y] = [DOMAIN_ORDER.indexOf(a), DOMAIN_ORDER.indexOf(b)];
    return (x < 0 ? 99 : x) - (y < 0 ? 99 : y) || a.localeCompare(b);
  });
  return [
    ...domains.map((d) => ({ id: d, rows: open.filter((r) => r.domain === d).sort(byActivity) })),
    { id: 'closed', rows: rows.filter((r) => r.state === 'closed').sort(byName) },
    { id: 'archived', rows: rows.filter((r) => r.state === 'archived').sort(byName) },
  ].filter((g) => g.rows.length > 0);
}

/** Lower case, no accents: "Líbano" is found by "libano". */
export function searchable(text: string): string {
  return text.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').trim();
}

/** Every word of the query is in the row. */
export function rowMatches(haystack: string, query: string): boolean {
  return searchable(query).split(/\s+/).every((w) => haystack.includes(w));
}
