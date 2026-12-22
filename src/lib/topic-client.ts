/**
 * topic-client.ts — what a topic's page does in the browser besides its
 * islands: open on the map when the address is of the map, follow old section
 * addresses, open the folded block a link points into, and mark in the bar the
 * section being read.
 */
import { isMapAddress } from './home-client';
import { scrollWithin } from './scroll-within';
import { SECTION_ANCHOR, TOPIC_SECTIONS } from './topic-view';

/** Section addresses of the page before plan 2.1, still in links people saved. */
const OLD: Record<string, string> = {
  events: SECTION_ANCHOR.latest, kpis: SECTION_ANCHOR.figures, map: SECTION_ANCHOR.map, timeline: SECTION_ANCHOR.timeline, casualties: SECTION_ANCHOR.casualties,
  economic: SECTION_ANCHOR.economic, claims: SECTION_ANCHOR.claims, political: SECTION_ANCHOR.political, military: SECTION_ANCHOR.military,
};

/** The element an address names on this page, whichever way it was written. */
export function topicTarget(hash: string): string | null {
  const id = decodeURIComponent(hash.replace(/^#/, ''));
  return id ? OLD[id] ?? id : null;
}

/** Which section the reader is in: the last whose top has passed under the bar. */
export function sectionInView(tops: readonly { id: string; top: number }[], line: number): string | null {
  let current: string | null = null;
  for (const s of tops) if (s.top <= line) current = s.id;
  return current;
}

/**
 * Keep the reader at the section they asked for. The scroll there is animated
 * and aims at where the section was; the map and the timeline it passes load on
 * the way and push it down. Anything the reader does themselves ends this.
 */
function arrive(el: HTMLElement, win: Window): void {
  const theirs = ['wheel', 'touchstart', 'keydown', 'pointerdown'] as const;
  let left = 3;
  const end = () => {
    clearTimeout(timer);
    win.removeEventListener('scrollend', check, true);
    for (const k of theirs) win.removeEventListener(k, end, true);
  };
  const check = () => {
    const margin = parseFloat(win.getComputedStyle(el).scrollMarginTop) || 0;
    const off = Math.abs(el.getBoundingClientRect().top - margin) > 8;
    if (off) el.scrollIntoView({ behavior: 'instant' });
    clearTimeout(timer);
    if (--left > 0) timer = win.setTimeout(check, 700);
    else end();
  };
  // Safari has no `scrollend` before version 26: the timer covers it.
  let timer = win.setTimeout(check, 1100);
  win.addEventListener('scrollend', check, true);
  for (const k of theirs) win.addEventListener(k, end, { capture: true, passive: true });
}

export function installTopicPage(doc: Document, win: Window): void {
  const goTo = (hash: string, always = false) => {
    const id = topicTarget(hash);
    const el = id ? doc.getElementById(id) : null;
    if (!el) return;
    let folded = false;
    for (let d = el.closest('details'); d; d = d.parentElement?.closest('details') ?? null) if (!d.open) { d.open = true; folded = true; }
    if (folded || always || `#${id}` !== hash) el.scrollIntoView({ behavior: 'instant' });
    arrive(el, win);
  };
  const map = doc.getElementById(SECTION_ANCHOR.map);
  if (win.location.hash) goTo(win.location.hash);
  else if (map && isMapAddress(win.location)) { map.scrollIntoView({ behavior: 'instant' }); arrive(map, win); }
  win.addEventListener('hashchange', () => goTo(win.location.hash));

  const bar = doc.querySelector<HTMLElement>('[data-topic-bar]');
  if (!bar) return;
  const links = new Map([...bar.querySelectorAll<HTMLAnchorElement>('a[href^="#sec-"]')].map((a) => [a.hash.slice(1), a]));
  const sections = TOPIC_SECTIONS.map((s) => doc.getElementById(SECTION_ANCHOR[s])).filter((e): e is HTMLElement => !!e && links.has(e.id));
  let shown: string | null = null;
  let queued = false;
  const mark = () => {
    queued = false;
    const id = sectionInView(sections.map((e) => ({ id: e.id, top: e.getBoundingClientRect().top })), bar.offsetHeight + win.innerHeight * 0.25);
    if (id === shown) return;
    if (shown) links.get(shown)?.removeAttribute('aria-current');
    shown = id;
    const link = id ? links.get(id) : undefined;
    link?.setAttribute('aria-current', 'true');
    if (link) scrollWithin(link, { behavior: 'instant', centerX: true });
  };
  win.addEventListener('scroll', () => { if (!queued) { queued = true; win.requestAnimationFrame(mark); } }, { passive: true });
  mark();
}
