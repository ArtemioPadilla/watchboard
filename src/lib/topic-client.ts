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

/** Where the section starts in the document, and whether the page was too short to bring it to the top. */
export interface Aim { top: number; short: boolean }

/** Did the page itself move the section since the last look? A scroll moves the reader, not the section. */
export function movedByLayout(before: Aim, now: Aim): boolean {
  return Math.abs(now.top - before.top) > 8 || (before.short && !now.short);
}

/**
 * Keep the reader at the section they asked for. The scroll there is animated
 * and aims at where the section was; the map and the timeline it passes load on
 * the way and push it down. Only a page that moved is corrected: a scroll that
 * ends elsewhere with the section still in its place is somebody going on (a
 * screen reader, the browser's own search, a link followed), and it ends this,
 * like anything the reader does with their hands. Returns how to stop it.
 */
function arrive(el: HTMLElement, win: Window): () => void {
  const theirs = ['wheel', 'touchstart', 'keydown', 'pointerdown'] as const;
  const margin = () => parseFloat(win.getComputedStyle(el).scrollMarginTop) || 0;
  const look = (): Aim => {
    const top = el.getBoundingClientRect().top + win.scrollY;
    return { top, short: top - margin() > el.ownerDocument.documentElement.scrollHeight - win.innerHeight };
  };
  let left = 3;
  let aim = look();
  const end = () => {
    clearTimeout(timer);
    win.removeEventListener('scrollend', scrolled, true);
    for (const k of theirs) win.removeEventListener(k, end, true);
  };
  const check = (scrollEnded: boolean) => {
    const now = look();
    const moved = movedByLayout(aim, now);
    if (Math.abs(now.top - win.scrollY - margin()) > 8) {
      if (moved) el.scrollIntoView({ behavior: 'instant' });
      else if (scrollEnded && !now.short) { end(); return; }
    }
    aim = now;
    clearTimeout(timer);
    if (--left > 0) timer = win.setTimeout(check, 700, false);
    else end();
  };
  // Only the page's own scroll: a list or the bar scrolling sideways ends its own.
  const scrolled = (e: Event) => { if (e.target === el.ownerDocument) check(true); };
  // Safari has no `scrollend` before version 26: the timer covers it.
  let timer = win.setTimeout(check, 1100, false);
  win.addEventListener('scrollend', scrolled, true);
  for (const k of theirs) win.addEventListener(k, end, { capture: true, passive: true });
  return end;
}

export function installTopicPage(doc: Document, win: Window): void {
  // One arrival at a time: Back to another section while the first is still settling pulled between the two.
  let settled = () => {};
  const settle = (el: HTMLElement) => { settled(); settled = arrive(el, win); };
  const goTo = (hash: string, always = false) => {
    const id = topicTarget(hash);
    const el = id ? doc.getElementById(id) : null;
    if (!el) return;
    let folded = false;
    for (let d = el.closest('details'); d; d = d.parentElement?.closest('details') ?? null) if (!d.open) { d.open = true; folded = true; }
    if (folded || always || `#${id}` !== hash) el.scrollIntoView({ behavior: 'instant' });
    settle(el);
  };
  const map = doc.getElementById(SECTION_ANCHOR.map);
  if (win.location.hash) goTo(win.location.hash);
  else if (map && isMapAddress(win.location)) { map.scrollIntoView({ behavior: 'instant' }); settle(map); }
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
