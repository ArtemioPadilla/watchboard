/**
 * not-found.ts — what the 404 page does in the browser. GitHub Pages serves
 * one file for every unknown address, so only here is it known which one it
 * was: the page speaks the language of the address, and an event without a
 * page in Spanish (plan 3.2: only the translated ones have it, and a text
 * that changes waits for its new translation) leads to its English one.
 */

export interface MissingEvent { topic: string; english: string }

/** `/es/{topic}/events/{slug}/` → the topic's page in Spanish and the event's in English. */
export function missingSpanishEvent(pathname: string, basePath = '/'): MissingEvent | null {
  const base = basePath.endsWith('/') ? basePath : `${basePath}/`;
  if (!pathname.startsWith(base)) return null;
  const m = pathname.slice(base.length).match(/^es\/([a-z0-9-]+)\/events\/(\d{4}-\d{2}-\d{2}-[a-z0-9-]+)\/?$/);
  return m && { topic: `${base}es/${m[1]}/`, english: `${base}${m[1]}/events/${m[2]}/` };
}

/** The language of an address: that of its first segment. */
export function addressLanguage(pathname: string, basePath = '/'): 'es' | 'fr' | 'pt' | null {
  const base = basePath.endsWith('/') ? basePath : `${basePath}/`;
  const first = pathname.startsWith(base) ? pathname.slice(base.length).split('/')[0] : '';
  return first === 'es' || first === 'fr' || first === 'pt' ? first : null;
}

export async function installNotFound(doc: Document, win: Window, basePath: string): Promise<void> {
  const { pathname } = win.location;
  const lang = addressLanguage(pathname, basePath);
  if (!lang) return;
  doc.documentElement.lang = lang;
  for (const el of doc.querySelectorAll<HTMLElement>('main [data-i18n]')) el.textContent = el.dataset[lang] ?? el.textContent;
  const event = missingSpanishEvent(pathname, basePath);
  const box = doc.querySelector<HTMLElement>('[data-missing-event]');
  if (!event || !box) return;
  // The event may be gone in both languages: offer the English page only once it answers.
  const there = await win.fetch(event.english, { method: 'HEAD' }).then((r) => r.ok, () => false);
  if (!there) return;
  box.querySelector<HTMLAnchorElement>('[data-english]')!.href = event.english;
  box.querySelector<HTMLAnchorElement>('[data-topic]')!.href = event.topic;
  box.hidden = false;
  doc.querySelector<HTMLElement>('[data-missing-page]')!.hidden = true;
}
