/**
 * topics-page.ts — `/topics/` and `/es/temas/` (plan 1.4): every topic the site
 * follows, as a list. Until then the only way to see them was the panel beside
 * the globe on the home page. Pure: the page passes the rows in.
 */
import { topicOpen, type FrameConfig } from './page-frame';
import type { Locale } from '../i18n/translations';

export interface TopicRow {
  slug: string;
  name: string;
  icon?: string;
  href: string;
  domain: string;
  region?: string;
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
const DOMAIN_ORDER = ['conflict', 'governance', 'disaster', 'security', 'human-rights', 'economy', 'science', 'space', 'culture'];

export function topicState(t: FrameConfig & { frozen?: unknown }, today: string): TopicRow['state'] {
  if (t.status === 'archived') return 'archived';
  if (!topicOpen(t, today)) return 'closed';
  return t.frozen ? 'paused' : 'live';
}

/**
 * Live topics by domain, the busiest first; the stories that ended are the end
 * of History, whatever their field was, and the archive is last. No empty group.
 */
export function topicGroups(rows: readonly TopicRow[], locale: Locale): TopicGroup[] {
  const byActivity = (a: TopicRow, b: TopicRow): number => b.activity - a.activity || b.updated.localeCompare(a.updated) || a.name.localeCompare(b.name, locale);
  const byName = (a: TopicRow, b: TopicRow): number => a.name.localeCompare(b.name, locale);
  const open = rows.filter((r) => r.state === 'live' || r.state === 'paused');
  const domains = [...new Set(open.map((r) => r.domain))].filter((d) => d !== 'history').sort((a, b) => {
    const [x, y] = [DOMAIN_ORDER.indexOf(a), DOMAIN_ORDER.indexOf(b)];
    return (x < 0 ? 99 : x) - (y < 0 ? 99 : y) || a.localeCompare(b);
  });
  return [
    ...domains.map((d) => ({ id: d, rows: open.filter((r) => r.domain === d).sort(byActivity) })),
    { id: 'history', rows: [...open.filter((r) => r.domain === 'history').sort(byActivity), ...rows.filter((r) => r.state === 'closed').sort(byName)] },
    { id: 'archived', rows: rows.filter((r) => r.state === 'archived').sort(byName) },
  ].filter((g) => g.rows.length > 0);
}
