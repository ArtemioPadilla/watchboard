import { useEffect, useRef } from 'react';
import { restoreFocus } from '../../../lib/dialog-a11y';

/**
 * Focus handling for the non-modal side panels (alerts, dossier) — A11Y-02.
 *
 * On open, focus moves to the panel's heading (tabIndex -1), so a screen
 * reader announces the panel and the next Tab walks its contents instead of
 * the page behind. On close, focus returns to whatever had it before (the
 * ⚠ button, the map) or, when that was <body> — the `A` shortcut, a
 * right-click — to `fallbackSelector`.
 *
 * The panels stay non-modal on purpose: clicking an alert flies the globe
 * and a dossier sits next to the map it describes, so the page must stay
 * usable. Escape closes them (each host already wires that).
 */
export function usePanelFocus(
  open: boolean,
  headingRef: React.RefObject<HTMLElement | null>,
  fallbackSelector?: string,
) {
  const previousRef = useRef<Element | null>(null);
  const fallbackRef = useRef(fallbackSelector);
  fallbackRef.current = fallbackSelector;

  useEffect(() => {
    if (!open) return;
    previousRef.current = document.activeElement;
    // preventScroll: the panel is fixed/absolute; scrolling the page to it
    // would move the map or globe under the visitor.
    headingRef.current?.focus({ preventScroll: true });
    return () => {
      const previous = previousRef.current;
      previousRef.current = null;
      // Only pull focus back if it is still in the panel being closed (or
      // fell to <body> when the panel unmounted). A visitor who clicked
      // somewhere else on the page keeps the focus they chose.
      const now = document.activeElement;
      const lostWithPanel = now === null || now === document.body || headingRef.current?.closest('[role="dialog"]')?.contains(now);
      if (lostWithPanel) {
        // After the panel's DOM is gone, so the heading is not a candidate.
        setTimeout(() => {
          const after = document.activeElement;
          if (after === null || after === document.body) restoreFocus(previous, fallbackRef.current);
        }, 0);
      }
    };
  }, [open, headingRef]);
}
