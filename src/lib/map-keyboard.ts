/**
 * Keyboard access to the 2D map's markers as ONE roving-tabindex group.
 *
 * Chromium makes an SVG element focusable as soon as it has a focus or blur
 * listener, and Leaflet adds both to every layer with a hover tooltip; marker
 * icons get `tabindex="0"` of their own. On /iran-conflict/ that was 226 Tab
 * stops inside the map (210 unnamed `path`s) before anything after it
 * (audit round 3, SEO #1; WCAG 2.4.1 / 4.1.2).
 *
 * Now exactly one marker is in the Tab order (`tabindex="0"`); the others are
 * `-1`, reached with the arrow keys, Home and End, and Enter or Space opens
 * the one focused (as a click would). Every marker gets `role="button"` and
 * the text of its tooltip as its name.
 */

export const MAP_MARKER_SELECTOR = '.leaflet-overlay-pane .leaflet-interactive, .leaflet-marker-pane .leaflet-interactive';

/** Keys that move within the group, and where they go. */
export function rovingTarget(current: number, key: string, count: number): number | null {
  if (count <= 0) return null;
  switch (key) {
    case 'ArrowRight':
    case 'ArrowDown':
      return (current + 1) % count;
    case 'ArrowLeft':
    case 'ArrowUp':
      return (current - 1 + count) % count;
    case 'Home':
      return 0;
    case 'End':
      return count - 1;
    default:
      return null;
  }
}

/** Keys that activate the focused marker. */
export function isActivationKey(key: string): boolean {
  return key === 'Enter' || key === ' ' || key === 'Spacebar';
}

interface TabbableLike {
  setAttribute(name: string, value: string): void;
  getAttribute(name: string): string | null;
}

/**
 * Make `elements` one group: the element at `active` (clamped; 0 when it is
 * out of range) is the only one with tabindex 0. Returns the index used.
 */
export function applyRovingTabindex(elements: readonly TabbableLike[], active: number): number {
  const idx = active >= 0 && active < elements.length ? active : 0;
  elements.forEach((el, i) => {
    const want = i === idx ? '0' : '-1';
    if (el.getAttribute('tabindex') !== want) el.setAttribute('tabindex', want);
  });
  return elements.length ? idx : -1;
}
