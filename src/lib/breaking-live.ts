/**
 * breaking-live.ts — "Last hours" on the home page and on /today/: what the
 * alerts already say and no page of ours tells yet (2027-01-02: readers of the
 * channels had the strikes on Iran five hours before the site would).
 *
 * The light scan chooses the rows (scripts/lib/breaking-feed.ts) and the Worker
 * serves them. They are headlines of others, with their outlet and a link to it,
 * and say so. When our own story is up the row goes there instead; when the page
 * already links it, the row goes. Nothing to show, or no answer: no block.
 */
import { ALERTS_WORKER_ALLOWED_ORIGIN } from './alerts-source';

export const BREAKING_HOURS = 6;
export const BREAKING_MAX = 3;
const POLL_MS = 5 * 60_000;

export interface BreakingItem {
  title: string;
  lang: 'en' | 'es';
  url: string;
  source: string;
  at: string;
  /** Absent when no topic of ours is about it. */
  tracker?: string;
  /** The topic's short name by language. */
  topic?: Record<string, string>;
  /** Our page on it, on `main`: it may still be on its way to the site. */
  eventPath?: string;
}
export interface BreakingFeed { en: BreakingItem[]; es: BreakingItem[] }

export interface BreakingRow extends BreakingItem {
  /** Our page on it, once it answers. */
  ours?: string;
}

const isHttps = (url: string): boolean => { try { return new URL(url).protocol === 'https:'; } catch { return false; } };

/** The rows of this page, in its language; only what is recent by the reader's clock. */
export function rowsFor(feed: BreakingFeed | undefined, locale: string, now: number): BreakingItem[] {
  const list = (locale === 'es' ? feed?.es : feed?.en) ?? [];
  return list.filter((i) => now - Date.parse(i.at) < BREAKING_HOURS * 3_600_000 && isHttps(i.url)).slice(0, BREAKING_MAX);
}

export const age = (at: string, now: number, lang: string): string => {
  const min = Math.max(1, Math.round((now - Date.parse(at)) / 60_000));
  return new Intl.RelativeTimeFormat(lang, { numeric: 'always' }).format(min < 60 ? -min : -Math.round(min / 60), min < 60 ? 'minute' : 'hour');
};

async function read(primary: string, fallback: string, get: typeof fetch): Promise<BreakingFeed | undefined> {
  let why: unknown;
  for (const url of [primary, fallback]) {
    try {
      const r = await get(url, { cache: 'no-cache' });
      if (r.ok) return ((await r.json()) as { breaking?: BreakingFeed }).breaking;
      why = `HTTP ${r.status}`;
    } catch (e) { why = e; }
  }
  throw why;
}

/** Our page on it in the page's language, else in English, once it is up. */
async function ours(item: BreakingItem, locale: string, base: string, get: typeof fetch): Promise<string | undefined> {
  if (!item.eventPath?.startsWith('/')) return undefined;
  const path = item.eventPath.slice(1);
  for (const url of locale === 'es' ? [`${base}es/${path}`, `${base}${path}`] : [`${base}${path}`]) {
    const r = await get(url, { method: 'HEAD' }).catch(() => undefined);
    if (r?.ok) return url;
  }
  return undefined;
}

export async function refreshBreaking(box: HTMLElement, get: typeof fetch = fetch, now = Date.now(), origin = location.origin): Promise<void> {
  const { locale = 'en', base = '/', live = '', copy = '', written = '' } = box.dataset;
  const list = box.querySelector('ol')!;
  try {
    const feed = await read(origin === ALERTS_WORKER_ALLOWED_ORIGIN ? live : copy, copy, get);
    const told = (i: BreakingItem) => Boolean(i.eventPath && box.ownerDocument.querySelector(`main a[href$="${CSS.escape(i.eventPath)}"]:not([data-breaking] a)`));
    const rows: BreakingRow[] = await Promise.all(rowsFor(feed, locale, now).filter((i) => !told(i)).map(async (i) => ({ ...i, ours: await ours(i, locale, base, get) })));
    list.replaceChildren(...rows.map((r) => {
      const doc = box.ownerDocument;
      const li = doc.createElement('li');
      const a = doc.createElement('a');
      a.href = r.ours ?? r.url;
      a.textContent = r.title;
      if (r.lang !== locale) a.lang = r.lang;
      if (!r.ours) { a.rel = 'noopener noreferrer'; a.target = '_blank'; }
      const note = doc.createElement('p');
      if (r.tracker && r.topic) {
        const topic = doc.createElement('a');
        topic.href = `${base}${locale === 'en' ? '' : `${locale}/`}${r.tracker}/`;
        topic.textContent = r.topic[locale] ?? r.topic.en;
        note.append(topic, ' · ');
      }
      note.append(`${r.source} · ${age(r.at, now, locale)}${r.ours ? ` · ${written}` : ''}`);
      li.append(a, note);
      return li;
    }));
    const more = box.querySelector('button')!;
    more.textContent = (more.dataset.label ?? '').replace('{n}', String(rows.length - 1));
    more.hidden = rows.length < 2;
    box.hidden = rows.length === 0;
  } catch (e) {
    // Rows already drawn stay, with their hour; a block never drawn stays hidden.
    console.warn('[breaking] the alerts could not be read', e);
  }
}

export function installBreaking(doc: Document): void {
  const box = doc.querySelector<HTMLElement>('[data-breaking]');
  if (!box) return;
  box.querySelector('button')!.addEventListener('click', () => {
    box.dataset.open = '';
    box.querySelector<HTMLElement>('li + li > a')?.focus();
  });
  void refreshBreaking(box);
  setInterval(() => { if (!doc.hidden) void refreshBreaking(box); }, POLL_MS);
}
