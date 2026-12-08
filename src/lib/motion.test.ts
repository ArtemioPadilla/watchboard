import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MOTION_CHANGED_EVENT,
  MOTION_STORAGE_KEY,
  isMotionStill,
  readMotionOverride,
  resolveStill,
  subscribeMotion,
  toggleMotion,
  writeMotionOverride,
} from './motion';

describe('resolveStill', () => {
  it('follows the OS setting when the visitor has not chosen', () => {
    expect(resolveStill(true, null)).toBe(true);
    expect(resolveStill(false, null)).toBe(false);
  });

  it('lets an explicit choice win in both directions', () => {
    expect(resolveStill(false, 'pause')).toBe(true);
    expect(resolveStill(true, 'play')).toBe(false);
  });
});

// Minimal browser stand-ins: vitest runs this suite in the node environment.
function installBrowser(osReduced: boolean) {
  const store = new Map<string, string>();
  const listeners = new Map<string, Set<(e: any) => void>>();
  const mqlListeners = new Set<() => void>();
  const mql = {
    matches: osReduced,
    addEventListener: (_: string, fn: () => void) => mqlListeners.add(fn),
    removeEventListener: (_: string, fn: () => void) => mqlListeners.delete(fn),
  };
  const attrs = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, v); },
    removeItem: (k: string) => { store.delete(k); },
  });
  vi.stubGlobal('window', {
    matchMedia: () => mql,
    addEventListener: (type: string, fn: (e: any) => void) => {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(fn);
    },
    removeEventListener: (type: string, fn: (e: any) => void) => listeners.get(type)?.delete(fn),
    dispatchEvent: (e: { type: string }) => { listeners.get(e.type)?.forEach(fn => fn(e)); return true; },
  });
  vi.stubGlobal('CustomEvent', class { type: string; detail: unknown; constructor(type: string, init?: { detail?: unknown }) { this.type = type; this.detail = init?.detail; } });
  vi.stubGlobal('document', {
    documentElement: {
      setAttribute: (k: string, v: string) => attrs.set(k, v),
      removeAttribute: (k: string) => attrs.delete(k),
    },
  });
  return {
    store,
    attrs,
    setOs(reduced: boolean) { mql.matches = reduced; mqlListeners.forEach(fn => fn()); },
    listenerCount: (type: string) => listeners.get(type)?.size ?? 0,
  };
}

describe('motion preference store', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  describe('with reduced motion requested by the OS', () => {
    let env: ReturnType<typeof installBrowser>;
    beforeEach(() => { env = installBrowser(true); writeMotionOverride(null); });

    it('is still by default', () => {
      expect(isMotionStill()).toBe(true);
    });

    it('the button can turn motion back on, and it persists', () => {
      toggleMotion();
      expect(env.store.get(MOTION_STORAGE_KEY)).toBe('play');
      expect(readMotionOverride()).toBe('play');
      expect(isMotionStill()).toBe(false);
      expect(env.attrs.has('data-motion')).toBe(false);
    });
  });

  describe('without an OS preference', () => {
    let env: ReturnType<typeof installBrowser>;
    beforeEach(() => { env = installBrowser(false); writeMotionOverride(null); });

    it('moves by default and the button pauses everything', () => {
      expect(isMotionStill()).toBe(false);
      toggleMotion();
      expect(isMotionStill()).toBe(true);
      expect(env.store.get(MOTION_STORAGE_KEY)).toBe('pause');
      // CSS animations stop through the attribute, not only the JS loops.
      expect(env.attrs.get('data-motion')).toBe('still');
      toggleMotion();
      expect(isMotionStill()).toBe(false);
    });

    it('notifies subscribers for the button and for an OS change, and unsubscribes', () => {
      const seen: boolean[] = [];
      const unsubscribe = subscribeMotion(() => seen.push(isMotionStill()));
      writeMotionOverride('pause');
      writeMotionOverride(null);
      env.setOs(true);
      expect(seen).toEqual([true, false, true]);
      expect(env.listenerCount(MOTION_CHANGED_EVENT)).toBe(1);
      unsubscribe();
      expect(env.listenerCount(MOTION_CHANGED_EVENT)).toBe(0);
    });

    it('ignores a garbage stored value', () => {
      env.store.set(MOTION_STORAGE_KEY, 'sideways');
      expect(readMotionOverride()).toBeNull();
      expect(isMotionStill()).toBe(false);
    });
  });

  it('keeps the choice for the page when localStorage throws (private mode)', () => {
    installBrowser(false);
    vi.stubGlobal('localStorage', {
      getItem: () => { throw new Error('denied'); },
      setItem: () => { throw new Error('denied'); },
      removeItem: () => { throw new Error('denied'); },
    });
    writeMotionOverride('pause');
    expect(isMotionStill()).toBe(true);
  });
});
