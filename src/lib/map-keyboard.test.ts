import { describe, expect, it } from 'vitest';
import { applyRovingTabindex, isActivationKey, rovingTarget } from './map-keyboard';

function el(tabindex: string | null = null) {
  const attrs = new Map<string, string>();
  if (tabindex !== null) attrs.set('tabindex', tabindex);
  return {
    setAttribute: (k: string, v: string) => void attrs.set(k, v),
    getAttribute: (k: string) => attrs.get(k) ?? null,
  };
}

describe('rovingTarget', () => {
  it('wraps around with the arrows and jumps with Home/End', () => {
    expect(rovingTarget(0, 'ArrowRight', 3)).toBe(1);
    expect(rovingTarget(2, 'ArrowDown', 3)).toBe(0);
    expect(rovingTarget(0, 'ArrowLeft', 3)).toBe(2);
    expect(rovingTarget(1, 'ArrowUp', 3)).toBe(0);
    expect(rovingTarget(1, 'Home', 3)).toBe(0);
    expect(rovingTarget(0, 'End', 3)).toBe(2);
  });
  it('ignores other keys and empty groups', () => {
    expect(rovingTarget(0, 'Tab', 3)).toBeNull();
    expect(rovingTarget(0, 'ArrowRight', 0)).toBeNull();
  });
});

describe('applyRovingTabindex', () => {
  it('leaves exactly one element in the Tab order', () => {
    const els = [el('0'), el(), el('0'), el()];
    expect(applyRovingTabindex(els, 2)).toBe(2);
    expect(els.map((e) => e.getAttribute('tabindex'))).toEqual(['-1', '-1', '0', '-1']);
  });
  it('falls back to the first element when the active one is gone', () => {
    const els = [el(), el()];
    expect(applyRovingTabindex(els, 5)).toBe(0);
    expect(els.map((e) => e.getAttribute('tabindex'))).toEqual(['0', '-1']);
    expect(applyRovingTabindex([], 0)).toBe(-1);
  });
});

describe('isActivationKey', () => {
  it('Enter and Space activate', () => {
    expect(isActivationKey('Enter')).toBe(true);
    expect(isActivationKey(' ')).toBe(true);
    expect(isActivationKey('a')).toBe(false);
  });
});
