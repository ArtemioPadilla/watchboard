/**
 * topic-client.ts — what a topic's page does in the browser besides its
 * islands: open on the map when the address is of the map, follow old section
 * addresses, open the folded block a link points into, mark in the bar the
 * section being read, and say which events are new to this reader.
 */
import { chapterFromHash } from './chapters';
import { globeAddress } from './globe-offer';
import { isMapAddress } from './home-client';
import { ENGLISH_ONLY_HASH } from './only-english';
import { parseSeen, SEEN_KEY, visitTopic, type Visit } from './last-visit';
import { scrollWithin } from './scroll-within';
import { SECTION_ANCHOR } from './topic-view';

/** Section addresses of the page before plan 2.1, still in links people saved. */
const OLD: Record<string, string> = {
  events: SECTION_ANCHOR.latest, kpis: SECTION_ANCHOR.figures, map: SECTION_ANCHOR.map, timeline: SECTION_ANCHOR.timeline, casualties: SECTION_ANCHOR.casualties,
  economic: SECTION_ANCHOR.economic, claims: SECTION_ANCHOR.claims, political: SECTION_ANCHOR.political, military: SECTION_ANCHOR.military,
};

/** The element an address names on this page, whichever way it was written. */
export function topicTarget(hash: string): string | null {
  const id = decodeURIComponent(hash.replace(/^#/, ''));
  // A chapter is drawn after the page: go to where they are read.
  if (chapterFromHash(id, 999) !== null) return SECTION_ANCHOR.timeline;
  return id ? OLD[id] ?? id : null;
}

/** Which section the reader is in: the last whose top has passed under the bar. */
export function sectionInView(tops: readonly { id: string; top: number }[], line: number): string | null {
  let current: string | null = null;
  for (const s of tops) if (s.top <= line) current = s.id;
  return current;
}

/**
 * Whether the address still names the section the reader has just left. A
 * browser that threw the page away opens it again at that name: back from a
 * news story read at the top, the reader landed on the map they had passed.
 */
export function leftBehind(hash: string, from: string | null, to: string | null): boolean {
  return !!hash && from !== to && topicTarget(hash) === from;
}

/** Back, forward and reload: the browser puts the reader where they were. */
export function browserRestores(win: Window): boolean {
  const nav = win.performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
  return nav?.type === 'back_forward' || nav?.type === 'reload';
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

/** "3 new to you", "since 18 Dec" (or the hour, when it was today): the words come from the page, in its language. */
export function freshWords(visit: Visit, w: { one: string; many: string; since: string }, locale: string, now: Date): { count: string; since: string } {
  const n = visit.fresh.length;
  const then = new Date(visit.since);
  const today = then.toDateString() === now.toDateString();
  // Intl and not rowDay(): the dictionary behind it would come down with every topic.
  const when = new Intl.DateTimeFormat(locale === 'en' ? 'en-GB' : locale, today ? { hour: 'numeric', minute: '2-digit' } : { day: 'numeric', month: 'short' }).format(then);
  return { count: (n === 1 ? w.one : w.many).replace('{n}', String(n)), since: w.since.replace('{when}', when) };
}

/** Mark what this reader has not seen, and remember what the page shows now. */
export function markFresh(doc: Document, win: Window, rows = '.topic-opening [data-event-id], #sec-latest [data-event-id]', title = '.tl-row-title'): void {
  const line = doc.querySelector<HTMLElement>('[data-topic-fresh]');
  const slug = line?.dataset.topicFresh;
  if (!line || !slug) return;
  const marked = [...doc.querySelectorAll<HTMLElement>(rows)];
  const now = Date.now();
  let visit: Visit | null;
  try {
    const ids = [...new Set(marked.map((e) => e.dataset.eventId as string))];
    const r = visitTopic(parseSeen(win.localStorage.getItem(SEEN_KEY)), slug, ids, now);
    win.localStorage.setItem(SEEN_KEY, JSON.stringify(r.store));
    visit = r.visit;
  } catch {
    return; // Storage closed or full: a page without the line.
  }
  if (!visit) return;
  const { one = '', many = '', since = '', mark = '' } = line.dataset;
  const words = freshWords(visit, { one, many, since }, doc.documentElement.lang, new Date(now));
  const when = doc.createElement('span');
  when.className = 'topic-fresh-since';
  when.textContent = ` ${words.since}`;
  line.append(words.count, when);
  const fresh = new Set(visit.fresh);
  for (const el of marked) {
    if (!fresh.has(el.dataset.eventId as string)) continue;
    const chip = doc.createElement('span');
    chip.className = 'topic-new';
    chip.lang = doc.documentElement.lang;
    chip.textContent = mark;
    // First in the text, so it is read before the title, not after.
    (el.querySelector(title) ?? el).prepend(chip, ' ');
  }
}

/** Sent here from a page of the topic that is only in English: say it, with the way back, and leave the address clean. */
function sayOnlyEnglish(doc: Document, win: Window): void {
  if (win.location.hash !== ENGLISH_ONLY_HASH) return;
  const note = doc.querySelector<HTMLElement>('[data-only-english]');
  win.history.replaceState(win.history.state, '', win.location.pathname + win.location.search);
  if (!note) return;
  const back = note.querySelector('a');
  if (back && doc.referrer.startsWith(`${win.location.origin}/`)) { back.href = doc.referrer; back.hidden = false; }
  note.hidden = false;
}

export function installTopicPage(doc: Document, win: Window): void {
  sayOnlyEnglish(doc, win);
  markFresh(doc, win);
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
  // The map writes its view in the address as it is used: the 3D page opens on the same dates and item.
  const globe = doc.querySelector<HTMLAnchorElement>('a.topic-globe-link');
  const plain = globe?.getAttribute('href') ?? '';
  for (const kind of ['pointerdown', 'click'] as const) globe?.addEventListener(kind, () => globe.setAttribute('href', globeAddress(plain, win.location.search)));

  const map = doc.getElementById(SECTION_ANCHOR.map);
  if (win.location.hash) goTo(win.location.hash);
  else if (map && !browserRestores(win) && isMapAddress(win.location)) { map.scrollIntoView({ behavior: 'instant' }); settle(map); }
  win.addEventListener('hashchange', () => goTo(win.location.hash));

  const bar = doc.querySelector<HTMLElement>('[data-topic-bar]');
  if (!bar) return;
  const links = new Map([...bar.querySelectorAll<HTMLAnchorElement>('a[href^="#sec-"]')].map((a) => [a.hash.slice(1), a]));
  // Going about the page is not going to another: Back from a news story took thirteen presses, one per section touched.
  for (const a of bar.querySelectorAll<HTMLAnchorElement>('a[href^="#"]')) {
    a.addEventListener('click', (e) => {
      if (e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      win.location.replace(a.hash);
    });
  }
  const row = bar.querySelector('ul');
  const moved = () => row?.toggleAttribute('data-moved', row.scrollLeft > 4);
  row?.addEventListener('scroll', moved, { passive: true });
  // The bar has them in the order of the page.
  const sections = [...links.keys()].map((id) => doc.getElementById(id)).filter((e): e is HTMLElement => !!e);
  let shown: string | null = null;
  /** The address while in that section. */
  let named = '';
  let queued = false;
  const mark = () => {
    queued = false;
    const id = sectionInView(sections.map((e) => ({ id: e.id, top: e.getBoundingClientRect().top })), bar.offsetHeight + win.innerHeight * 0.25);
    if (id === shown) { named = win.location.hash; return; }
    // Not one just pressed: its own scroll has not begun.
    if (win.location.hash === named && leftBehind(named, shown, id)) win.history.replaceState(win.history.state, '', win.location.pathname + win.location.search);
    named = win.location.hash;
    if (shown) links.get(shown)?.removeAttribute('aria-current');
    shown = id;
    const link = id ? links.get(id) : undefined;
    link?.setAttribute('aria-current', 'true');
    if (link) scrollWithin(link, { behavior: 'instant', centerX: true });
  };
  win.addEventListener('scroll', () => { if (!queued) { queued = true; win.requestAnimationFrame(mark); } }, { passive: true });
  mark();
}
