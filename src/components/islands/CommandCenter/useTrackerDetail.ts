import { useEffect, useState } from 'react';
import type { Locale } from '../../../i18n/translations';
import { fallbackLang } from '../../../lib/fallback-lang';
import type { Bilingual } from '../../../lib/topic-facts';
import type { TrackerCardDetail } from '../../../lib/tracker-directory-utils';

/**
 * /api/cards/{slug}.json, asked for when a topic is chosen, told on a phone or
 * compared. The page itself carries only the shell of each topic. One cache
 * for all: what one asked for is there for the next.
 */

const CACHE = new Map<string, TrackerCardDetail>();
const IN_FLIGHT = new Map<string, Promise<TrackerCardDetail | null>>();

function getBasePath(): string {
  const raw = (import.meta as any).env?.BASE_URL ?? '/';
  return raw.endsWith('/') ? raw : `${raw}/`;
}

export function fetchTrackerDetail(slug: string): Promise<TrackerCardDetail | null> {
  const cached = CACHE.get(slug);
  if (cached) return Promise.resolve(cached);

  const inflight = IN_FLIGHT.get(slug);
  if (inflight) return inflight;

  const url = `${getBasePath()}api/cards/${slug}.json`;

  const promise = fetch(url, { credentials: 'omit' })
    .then(r => (r.ok ? r.json() : null))
    .then((data: TrackerCardDetail | null) => {
      if (data) CACHE.set(slug, data);
      IN_FLIGHT.delete(slug);
      return data;
    })
    .catch(() => {
      IN_FLIGHT.delete(slug);
      return null;
    });

  IN_FLIGHT.set(slug, promise);
  return promise;
}

/** Fire and forget: the next story of the phone. */
export function prefetchTrackerDetail(slug: string): void {
  if (!CACHE.has(slug) && !IN_FLIGHT.has(slug)) void fetchTrackerDetail(slug);
}

/** A text of the detail in the page's language, or in English and marked so. */
export function sayIn(locale: Locale, text: Bilingual | undefined): { text: string; lang?: 'en' } | undefined {
  if (!text) return undefined;
  return locale === 'es' && text.es ? { text: text.es } : { text: text.text, lang: fallbackLang(locale, true) };
}

/** The detail of several topics, as they arrive; `loading` until every one has answered. */
export function useTrackerDetails(slugs: readonly string[]): { details: Map<string, TrackerCardDetail>; loading: boolean } {
  const wanted = slugs.join(' ');
  const [answered, setAnswered] = useState('');
  useEffect(() => {
    let left = false;
    void Promise.all(wanted.split(' ').filter(Boolean).map(fetchTrackerDetail)).then(() => { if (!left) setAnswered(wanted); });
    return () => { left = true; };
  }, [wanted]);
  return { details: new Map(slugs.flatMap((s) => { const d = CACHE.get(s); return d ? [[s, d] as const] : []; })), loading: answered !== wanted };
}

/** The detail of one topic; undefined while it loads or when there is none. */
export function useTrackerDetail(slug: string | undefined): { detail: TrackerCardDetail | undefined } {
  const { details } = useTrackerDetails(slug ? [slug] : []);
  return { detail: slug ? details.get(slug) : undefined };
}
