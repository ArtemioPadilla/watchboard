import { describe, it, expect } from 'vitest';
import { cooldownSecondsLeft, isStandaloneDisplay, refreshButtonPlacement } from './pwa-refresh';

describe('pwa refresh button (audit 2026-12-19)', () => {
  it('shows only in the installed app, never as a floating button in a browser tab', () => {
    expect(refreshButtonPlacement({ standalone: false, hasNav: false })).toBe('none');
    expect(refreshButtonPlacement({ standalone: false, hasNav: true })).toBe('none');
    expect(refreshButtonPlacement({ standalone: true, hasNav: true })).toBe('nav');
    expect(refreshButtonPlacement({ standalone: true, hasNav: false })).toBe('floating');
  });

  it('recognises standalone display mode and iOS home-screen apps', () => {
    expect(isStandaloneDisplay({ displayModeStandalone: false })).toBe(false);
    expect(isStandaloneDisplay({ displayModeStandalone: true })).toBe(true);
    expect(isStandaloneDisplay({ displayModeStandalone: false, iosStandalone: true })).toBe(true);
  });

  it('counts the cooldown in whole seconds so the button can say how long', () => {
    expect(cooldownSecondsLeft(10_000, 9_000)).toBe(4);
    expect(cooldownSecondsLeft(10_000, 5_000)).toBe(0);
    expect(cooldownSecondsLeft(10_000, 0)).toBe(0);
    expect(cooldownSecondsLeft(10_000, 9_999)).toBe(5);
  });
});
