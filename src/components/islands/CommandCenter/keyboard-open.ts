/**
 * Keyboard path from a feed row to its dashboard (audit round 2, #7).
 *
 * Enter on a feed row's link selects the tracker, as a click does; the row is
 * then replaced by the expanded card, so the focused link unmounted and a
 * second Enter did nothing: a "link" that never navigated for keyboard and
 * screen-reader users. A keyboard activation (a click with `detail === 0`)
 * now asks the expanded card to take focus on its "Open dashboard" link, so
 * the next Enter opens the tracker. A mouse click keeps focus where it was.
 */
let pending: string | null = null;

/** Called by the feed row when the keyboard selected `slug`. */
export function requestOpenLinkFocus(slug: string): void {
  pending = slug;
}

/** True once for the slug the keyboard selected; the expanded card then focuses its link. */
export function takeOpenLinkFocus(slug: string): boolean {
  if (pending !== slug) return false;
  pending = null;
  return true;
}

/** A click the keyboard produced (Enter/Space on a link or button) rather than a pointer. */
export function isKeyboardClick(e: { detail: number }): boolean {
  return e.detail === 0;
}
