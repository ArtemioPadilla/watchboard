import { useEffect, useState, type RefObject } from 'react';

/**
 * Whether at least `ratio` of an element is in the window. The map of the home
 * page is below the edition (plan 1.5): what it plays by itself — the tour of
 * the globe, the stories, its rotation — waits until the reader is there.
 *
 * True until measured, so the first render is the server's.
 */
export function useOnScreen(ref: RefObject<HTMLElement | null>, ratio = 0.25): boolean {
  const [on, setOn] = useState(true);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver((entries) => setOn(entries[entries.length - 1].intersectionRatio >= ratio), { threshold: [0, ratio] });
    io.observe(el);
    return () => io.disconnect();
  }, [ref, ratio]);
  return on;
}
