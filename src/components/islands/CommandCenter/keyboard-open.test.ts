import { describe, it, expect } from 'vitest';
import { isKeyboardClick, requestOpenLinkFocus, takeOpenLinkFocus } from './keyboard-open';

describe('keyboard-open (audit round 2, #7)', () => {
  it('hands the focus request to the selected slug once', () => {
    requestOpenLinkFocus('gaza-war');
    expect(takeOpenLinkFocus('iran-conflict')).toBe(false);
    expect(takeOpenLinkFocus('gaza-war')).toBe(true);
    expect(takeOpenLinkFocus('gaza-war')).toBe(false);
  });
  it('tells a keyboard click (detail 0) from a pointer click', () => {
    expect(isKeyboardClick({ detail: 0 })).toBe(true);
    expect(isKeyboardClick({ detail: 1 })).toBe(false);
  });
});
