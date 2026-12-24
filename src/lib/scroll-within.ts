/**
 * scroll-within.ts — bring a row into view inside its own list.
 *
 * `scrollIntoView` also scrolls the page and drags the reader away from what
 * they were reading.
 */

const scrolls = (style: string): boolean => style === 'auto' || style === 'scroll';

/** The nearest ancestor that scrolls in either direction; never the page itself. */
function scroller(el: HTMLElement): HTMLElement | null {
  for (let box = el.parentElement; box && box !== document.body; box = box.parentElement) {
    const css = getComputedStyle(box);
    if (scrolls(css.overflowY) && box.scrollHeight > box.clientHeight) return box;
    if (scrolls(css.overflowX) && box.scrollWidth > box.clientWidth) return box;
  }
  return null;
}

/** Whether `el`, or a box around it inside `within`, scrolls up and down by itself. */
export function scrollsItself(el: Element, within: Element): boolean {
  for (let box: Element | null = el; box && box !== within; box = box.parentElement) {
    if (scrolls(getComputedStyle(box).overflowY) && box.scrollHeight > box.clientHeight) return true;
  }
  return false;
}

/** How far to scroll so that [from, to] fits in [0, size]: 0 when it already does, or centred. */
export function scrollDelta(from: number, to: number, size: number, center = false): number {
  if (center) return (from + to) / 2 - size / 2;
  if (from < 0) return from;
  if (to > size) return Math.min(from, to - size);
  return 0;
}

export function scrollWithin(el: HTMLElement, { behavior = 'smooth', centerX = false }: { behavior?: ScrollBehavior; centerX?: boolean } = {}): void {
  const box = scroller(el);
  if (!box) return;
  const [b, r] = [box.getBoundingClientRect(), el.getBoundingClientRect()];
  // What stays on top of the box (a search that is always in sight) covers that much of it.
  const cover = parseFloat(getComputedStyle(box).scrollPaddingTop) || 0;
  const top = scrollDelta(r.top - b.top - cover, r.bottom - b.top - cover, box.clientHeight - cover);
  const left = scrollDelta(r.left - b.left, r.right - b.left, box.clientWidth, centerX);
  if (top || left) box.scrollBy({ top, left, behavior });
}
