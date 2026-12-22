/**
 * follows.ts — the topics a reader follows (plan 4.1), kept in their browser
 * only. One list for every page: the map, a topic, an event and the edition.
 */
export const FOLLOWS_KEY = 'watchboard-follows';
/** Fired on window after every change, so everything on the page agrees. */
export const FOLLOWS_CHANGED_EVENT = 'watchboard:follows-changed';

/** The list as saved; anything unreadable is an empty one. */
export function parseFollows(raw: string | null): string[] {
  try {
    const data: unknown = JSON.parse(raw ?? '');
    return Array.isArray(data) ? [...new Set(data.filter((s): s is string => typeof s === 'string' && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(s)))] : [];
  } catch {
    return [];
  }
}

export function toggled(list: readonly string[], slug: string): string[] {
  return list.includes(slug) ? list.filter((s) => s !== slug) : [...list, slug];
}

export function loadFollows(): string[] {
  try {
    return parseFollows(localStorage.getItem(FOLLOWS_KEY));
  } catch {
    return [];
  }
}

/** Follow or stop following. Returns the new list, which every mount also hears. */
export function toggleFollow(slug: string): string[] {
  const next = toggled(loadFollows(), slug);
  try { localStorage.setItem(FOLLOWS_KEY, JSON.stringify(next)); } catch { /* full or closed: this page still hears it */ }
  window.dispatchEvent(new CustomEvent(FOLLOWS_CHANGED_EVENT, { detail: next }));
  return next;
}

/** Hear changes made on this page and in the reader's other tabs. */
export function onFollowsChange(hear: (list: string[]) => void): () => void {
  const here = (e: Event) => hear((e as CustomEvent<string[]>).detail);
  const elsewhere = (e: StorageEvent) => { if (e.key === FOLLOWS_KEY) hear(parseFollows(e.newValue)); };
  window.addEventListener(FOLLOWS_CHANGED_EVENT, here);
  window.addEventListener('storage', elsewhere);
  return () => {
    window.removeEventListener(FOLLOWS_CHANGED_EVENT, here);
    window.removeEventListener('storage', elsewhere);
  };
}
