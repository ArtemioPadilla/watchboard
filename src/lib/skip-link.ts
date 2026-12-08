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
