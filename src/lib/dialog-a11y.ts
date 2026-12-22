/**
 * Small DOM helpers for dialogs and side panels (A11Y-01, A11Y-02).
 *
 * The onboarding tour used to mount two `aria-modal` dialogs at once on
 * desktop, each with its own window-level Tab trap; the traps fought over
 * every keypress and Tab stayed on one button for ever, while the page
 * behind stayed reachable to screen readers. These helpers keep the rules in
 * one place: one modal at a time (a stack — only the top one handles Tab),
 * the page behind it `inert`, focus cycles over what is actually focusable,
 * and focus goes back where it came from when the dialog closes.
 *
 * The pure parts (`cycleTarget`, `inertSiblings`) take plain shapes so they
 * can be unit-tested without a DOM.
 */

export const FOCUSABLE_SELECTOR = [
  'a[href]',
  'area[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  'iframe',
  'audio[controls]',
  'video[controls]',
  '[contenteditable]:not([contenteditable="false"])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

/**
 * Which element Tab (or Shift+Tab) should move to, or null to let the
 * browser move focus itself (the next element is still inside the dialog).
 * `current` outside the list (focus escaped, or on the dialog container)
 * wraps to the first (last when going backwards) element.
 */
export function cycleTarget<T>(focusables: readonly T[], current: T | null, backwards: boolean): T | null {
  if (focusables.length === 0) return null;
  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  const idx = current === null ? -1 : focusables.indexOf(current);
  if (idx === -1) return backwards ? last : first;
  if (backwards && idx === 0) return last;
  if (!backwards && idx === focusables.length - 1) return first;
  return null;
}

/**
 * Make every child of `parent` inert except the one holding `keep`.
 * Returns the undo function; it only re-enables what it disabled, so a
 * sibling that was already inert (another modal's work) stays inert.
 */
export function inertSiblings<T extends { inert: boolean; contains(other: T): boolean }>(
  keep: T,
  parent: { children: ArrayLike<T> },
): () => void {
  const changed: T[] = [];
  for (const child of Array.from(parent.children)) {
    if (child === keep || child.contains(keep)) continue;
    if (child.inert) continue;
    child.inert = true;
    changed.push(child);
  }
  return () => { for (const el of changed) el.inert = false; };
}

/**
 * Everything on the page but `el` and its ancestors made inert, wherever in
 * the document `el` sits (a map shown full screen in place). Returns the undo.
 */
export function inertAround(el: HTMLElement): () => void {
  const undo: (() => void)[] = [];
  for (let node = el; node.parentElement && node !== document.body; node = node.parentElement) {
    undo.push(inertSiblings<HTMLElement>(node, { children: Array.from(node.parentElement.children).filter((c): c is HTMLElement => c instanceof HTMLElement) }));
  }
  return () => { for (const u of undo) u(); };
}

/** Focusable, visible, non-inert descendants in DOM order. */
export function focusableWithin(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter((el) => {
    if (el.closest('[inert]')) return false;
    if (el.getAttribute('aria-hidden') === 'true') return false;
    // display:none / detached elements have no boxes and cannot take focus.
    return el.getClientRects().length > 0;
  });
}

// Open modals, innermost last. Only the top one traps Tab, so a nested or
// leftover modal can never fight the active one for the same keypress.
const modalStack: HTMLElement[] = [];

export interface ModalHandle {
  release(): void;
}

/**
 * Turn `dialog` into the active modal: background inert, Tab cycles inside.
 * `dialog` must be (or sit inside) a direct child of `document.body` — the
 * tour's portals are. Call `release()` on close.
 */
export function activateModal(dialog: HTMLElement): ModalHandle {
  modalStack.push(dialog);
  let host: HTMLElement = dialog;
  while (host.parentElement && host.parentElement !== document.body) host = host.parentElement;
  const undoInert = host.parentElement === document.body
    ? inertSiblings<HTMLElement>(host, {
      // body may hold the odd non-HTML node (an SVG sprite); those carry no
      // focusable content worth hiding.
      children: Array.from(document.body.children).filter((c): c is HTMLElement => c instanceof HTMLElement),
    })
    : () => {};

  const onKey = (e: KeyboardEvent) => {
    if (e.key !== 'Tab') return;
    if (modalStack[modalStack.length - 1] !== dialog) return;
    const items = focusableWithin(dialog);
    if (items.length === 0) {
      e.preventDefault();
      return;
    }
    const target = cycleTarget(items, document.activeElement as HTMLElement | null, e.shiftKey);
    if (target) {
      e.preventDefault();
      target.focus();
    }
  };
  document.addEventListener('keydown', onKey, true);

  return {
    release() {
      document.removeEventListener('keydown', onKey, true);
      const i = modalStack.lastIndexOf(dialog);
      if (i !== -1) modalStack.splice(i, 1);
      undoInert();
    },
  };
}

/**
 * Where focus should return when a dialog closes: the element that had it
 * when the dialog opened, if it is still in the page and focusable; else
 * the fallback (e.g. the toolbar button that toggles the panel — the
 * keyboard shortcut opens it with focus on <body>, and returning there
 * would drop a keyboard user at the top of the page).
 */
export function restoreFocus(previous: Element | null, fallbackSelector?: string): void {
  if (typeof document === 'undefined') return;
  const candidates: Array<Element | null> = [previous];
  if (fallbackSelector) candidates.push(document.querySelector(fallbackSelector));
  for (const el of candidates) {
    if (!(el instanceof HTMLElement)) continue;
    if (el === document.body || !el.isConnected) continue;
    if (el.closest('[inert]')) continue;
    el.focus();
    if (document.activeElement === el) return;
  }
}
