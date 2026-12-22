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

/** Closer than this to where they were going, the reader is there. */
const NEAR = 8;

/**
 * What to do with a reader found at `at` who asked for the section that `goal`
 * brings to the top (`was`, the last time it was looked at). Until they have
 * arrived once, anywhere else is the scroll itself gone wrong: aimed at where
 * the section was, it falls short, or overshoots by 500 px where the browser
 * makes up for the growth on the way. Afterwards only a page that moved is
 * corrected; elsewhere with the section still in its place is somebody going
 * on (a screen reader, the browser's own search, a link followed).
 */
export function arrivalStep(s: { goal: number; at: number; was: number; arrived: boolean }): 'stay' | 'correct' | 'leave' {
  if (Math.abs(s.goal - s.at) <= NEAR) return 'stay';
  return !s.arrived || Math.abs(s.goal - s.was) > NEAR ? 'correct' : 'leave';
}

/**
 * Keep the reader at the section they asked for. The scroll there is animated,
 * and the map and the timeline it passes load on the way and push it down.
 * Anything the reader does with their hands ends this. Returns how to stop it.
 */
function arrive(el: HTMLElement, win: Window): () => void {
  const theirs = ['wheel', 'touchstart', 'keydown', 'pointerdown'] as const;
  const page = el.ownerDocument.documentElement;
  /** The scroll that brings the section to the top, or as near as the page allows. */
  const goalNow = () => {
    const top = el.getBoundingClientRect().top + win.scrollY - (parseFloat(win.getComputedStyle(el).scrollMarginTop) || 0);
    return Math.max(0, Math.min(top, page.scrollHeight - win.innerHeight));
  };
  let left = 3;
  let was = goalNow();
  let arrived = false;
  let scrolledAt = -Infinity;
  const end = () => {
    clearTimeout(timer);
    win.removeEventListener('scroll', moving);
    win.removeEventListener('scrollend', stopped, true);
    for (const k of theirs) win.removeEventListener(k, end, true);
  };
  const look = () => {
    clearTimeout(timer);
    const goal = goalNow();
    const step = arrivalStep({ goal, at: win.scrollY, was, arrived });
    if (step === 'leave') return end();
    if (step === 'correct') el.scrollIntoView({ behavior: 'instant' });
    was = goal;
    arrived = true;
    if (--left > 0) timer = win.setTimeout(wait, 700);
    else end();
  };
  // Never in the middle of a scroll: a jump there adds to it instead of ending it.
  const wait = () => { if (performance.now() - scrolledAt < 150) timer = win.setTimeout(wait, 150); else look(); };
  const moving = () => { scrolledAt = performance.now(); };
  // Only the page's own scroll: a list or the bar scrolling sideways ends its own.
  const stopped = (e: Event) => { if (e.target === el.ownerDocument) look(); };
  // Safari has no `scrollend` before version 26: the timer covers it.
  let timer = win.setTimeout(wait, 1100);
  win.addEventListener('scroll', moving, { passive: true });
  win.addEventListener('scrollend', stopped, true);
  for (const k of theirs) win.addEventListener(k, end, { capture: true, passive: true });
  if (arrivalStep({ goal: was, at: win.scrollY, was, arrived }) === 'stay') arrived = true;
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
