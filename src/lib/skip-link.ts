/**
 * The skip link (`<a class="skip-link" href="#main-content">` in
 * BaseLayout) only moves focus if its target can take focus. `<main>` cannot,
 * so after Enter the focus stayed on <body>: Chrome moves its sequential
 * starting point, VoiceOver/Safari do not (audit A7,
 * docs/reviews/2026-12/audits/accesibilidad-traducciones.md).
 *
 * `tabindex="-1"` makes the target focusable by the fragment navigation
 * without adding it to the Tab order. Done here, once, rather than on the
 * `<main>` of every page, so a page added later cannot forget it.
 */
export const SKIP_TARGET_ID = 'main-content';

interface DocLike {
  getElementById(id: string): { hasAttribute(n: string): boolean; setAttribute(n: string, v: string): void } | null;
}

/** Returns true when the page has a target (and it is now focusable). */
export function prepareSkipTarget(doc: DocLike): boolean {
  const target = doc.getElementById(SKIP_TARGET_ID);
  if (!target) return false;
  if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1');
  return true;
}

/**
 * A page with two layouts (the tracker dashboard: desktop and the mobile tab
 * shell, one hidden by CSS) has its `#main-content` in the desktop one, so on
 * a phone the skip link led nowhere (audit round 3, SEO #2). The other
 * layout's main region carries this attribute; the skip link goes to
 * whichever target is rendered.
 */
export const ALT_SKIP_TARGET_ATTR = 'data-skip-target';

interface TargetLike {
  id: string;
  getClientRects(): { length: number };
  hasAttribute(n: string): boolean;
  setAttribute(n: string, v: string): void;
  focus(): void;
}

interface SkipDocLike {
  getElementById(id: string): TargetLike | null;
  querySelectorAll(selector: string): ArrayLike<TargetLike>;
}

/** `#main-content` when it is rendered, else the first rendered alternative. */
export function visibleSkipTarget(doc: SkipDocLike): TargetLike | null {
  const main = doc.getElementById(SKIP_TARGET_ID);
  if (main && main.getClientRects().length > 0) return main;
  for (const el of Array.from(doc.querySelectorAll(`[${ALT_SKIP_TARGET_ATTR}]`))) {
    if (el.getClientRects().length > 0) return el;
  }
  return main;
}

/**
 * Wire the skip link (`a.skip-link`) to the rendered target: when
 * `#main-content` is hidden, Enter focuses the alternative instead.
 */
export function installSkipLink(doc: SkipDocLike & { querySelector(s: string): { addEventListener(t: 'click', l: (e: { preventDefault(): void }) => void): void } | null }): void {
  for (const el of Array.from(doc.querySelectorAll(`[${ALT_SKIP_TARGET_ATTR}]`))) {
    if (!el.hasAttribute('tabindex')) el.setAttribute('tabindex', '-1');
  }
  doc.querySelector('a.skip-link')?.addEventListener('click', (e) => {
    const target = visibleSkipTarget(doc);
    if (!target || target.id === SKIP_TARGET_ID) return;
    e.preventDefault();
    target.focus();
  });
}
