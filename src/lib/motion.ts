/**
 * Motion preference: whether the page may move on its own.
 *
 * Two inputs decide it:
 *   1. the OS setting `prefers-reduced-motion: reduce`;
 *   2. the visitor's explicit choice from the visible pause/play button
 *      (WCAG 2.2.2 asks for one on anything that moves for more than 5 s),
 *      stored in localStorage so it survives a reload.
 *
 * An explicit choice wins over the OS setting in both directions: a visitor
 * with reduced motion can still press play, and anyone can press pause.
 *
 * "Still" means: no auto-rotating globe, no broadcast auto-cycle, no
 * auto-advancing stories or image carousels, camera moves are instant
 * jumps instead of fly-tos, and the CSS animations are neutralised through
 * `html[data-motion="still"]` (see global.css), mirroring the
 * `prefers-reduced-motion` block.
 *
 * Deliberately framework-free so the non-React loops (globe.gl, the
 * broadcast rAF) can read it synchronously; `useMotionPreference` wraps it
 * for React.
 */

export type MotionOverride = 'pause' | 'play';

export const MOTION_STORAGE_KEY = 'watchboard:motion-v1';
export const MOTION_CHANGED_EVENT = 'watchboard:motion-changed';
export const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

/** Pure decision: an explicit override wins, otherwise follow the OS. */
export function resolveStill(osReduced: boolean, override: MotionOverride | null): boolean {
  if (override === 'pause') return true;
  if (override === 'play') return false;
  return osReduced;
}

export function readOsReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  try {
    return window.matchMedia(REDUCED_MOTION_QUERY).matches;
  } catch {
    return false;
  }
}

export function readMotionOverride(): MotionOverride | null {
  try {
    const raw = globalThis.localStorage?.getItem(MOTION_STORAGE_KEY);
    return raw === 'pause' || raw === 'play' ? raw : null;
  } catch {
    return null;
  }
}

/** Mirror the state onto <html> so CSS can stop animations for the pause button too. */
export function applyMotionAttribute(still: boolean): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  if (still) root.setAttribute('data-motion', 'still');
  else root.removeAttribute('data-motion');
}

/**
 * Store an explicit choice (or clear it with null) and tell every mounted
 * surface. Storage failures (private mode) still notify, so the choice holds
 * for this page view.
 */
export function writeMotionOverride(value: MotionOverride | null): void {
  try {
    const ls = globalThis.localStorage;
    if (ls) {
      if (value === null) ls.removeItem(MOTION_STORAGE_KEY);
      else ls.setItem(MOTION_STORAGE_KEY, value);
    }
  } catch {
    /* storage unavailable — the event below still applies it to this page */
  }
  memoryOverride = value;
  hasMemoryOverride = true;
  applyMotionAttribute(isMotionStill());
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(MOTION_CHANGED_EVENT, { detail: { override: value } }));
  }
}

// When localStorage throws, the in-memory copy keeps the choice for this page.
let memoryOverride: MotionOverride | null = null;
let hasMemoryOverride = false;

function currentOverride(): MotionOverride | null {
  const stored = readMotionOverride();
  if (stored !== null) return stored;
  return hasMemoryOverride ? memoryOverride : null;
}

/** Current answer for code that cannot subscribe (rAF loops, imperative globe handles). */
export function isMotionStill(): boolean {
  return resolveStill(readOsReducedMotion(), currentOverride());
}

/** The toggle: pausing when moving, playing when still. */
export function toggleMotion(): void {
  writeMotionOverride(isMotionStill() ? 'play' : 'pause');
}

/**
 * Subscribe to every change: the OS setting flipping and the pause button.
 * Returns the unsubscribe function (the shape useSyncExternalStore wants).
 */
export function subscribeMotion(onChange: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const handler = () => {
    applyMotionAttribute(isMotionStill());
    onChange();
  };
  window.addEventListener(MOTION_CHANGED_EVENT, handler);
  // Another tab pressing the button.
  const onStorage = (e: StorageEvent) => { if (e.key === MOTION_STORAGE_KEY) handler(); };
  window.addEventListener('storage', onStorage);
  let mql: MediaQueryList | null = null;
  try {
    mql = typeof window.matchMedia === 'function' ? window.matchMedia(REDUCED_MOTION_QUERY) : null;
  } catch {
    mql = null;
  }
  mql?.addEventListener?.('change', handler);
  return () => {
    window.removeEventListener(MOTION_CHANGED_EVENT, handler);
    window.removeEventListener('storage', onStorage);
    mql?.removeEventListener?.('change', handler);
  };
}

/** Snapshot for useSyncExternalStore (client). */
export function getMotionSnapshot(): boolean {
  return isMotionStill();
}
