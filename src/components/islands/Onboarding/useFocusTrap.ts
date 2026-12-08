import { useEffect } from 'react';
import { activateModal, restoreFocus } from '../../../lib/dialog-a11y';

/**
 * Makes the dialog in `containerRef` the page's active modal while mounted
 * (and while `active`): the rest of the page is `inert`, Tab and Shift+Tab
 * cycle over the dialog's own buttons, and focus returns to where it was
 * when the dialog goes away.
 *
 * `containerRef` must point at the portal root (a direct child of <body>).
 * The trap lives in src/lib/dialog-a11y.ts; only the topmost modal acts on
 * Tab, which is what stops two tours from fighting over the same key.
 */
export function useFocusTrap(containerRef: React.RefObject<HTMLElement | null>, active = true) {
  useEffect(() => {
    const root = containerRef.current;
    if (!active || !root) return;
    const previous = document.activeElement;
    const handle = activateModal(root);
    return () => {
      handle.release();
      // A step replaced by the next one keeps focus inside the tour (the new
      // step focuses its own button after this runs); only a tour that
      // closed hands focus back to the page.
      setTimeout(() => {
        const now = document.activeElement;
        if (now === null || now === document.body) restoreFocus(previous);
      }, 0);
    };
  }, [containerRef, active]);
}
