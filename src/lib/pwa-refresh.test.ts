import { describe, it, expect } from 'vitest';
import { controllerChangeAction, cooldownSecondsLeft, isStandaloneDisplay, refreshButtonPlacement, updateBannerWords } from './pwa-refresh';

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

describe('service worker taking control (2026-12-20: every first visit loaded twice)', () => {
  it('does nothing when the worker claims a page that had none: the first visit', () => {
    expect(controllerChangeAction({ hadController: false, refreshing: false })).toBe('none');
  });
  it('offers an update instead of reloading under the reader', () => {
    expect(controllerChangeAction({ hadController: true, refreshing: false })).toBe('banner');
  });
  it('leaves a refresh the reader asked for alone', () => {
    expect(controllerChangeAction({ hadController: true, refreshing: true })).toBe('none');
  });
  it('words the banner in the page language', () => {
    expect(updateBannerWords('es').update).toBe('Actualizar');
    expect(updateBannerWords('pt-BR').update).toBe('Atualizar');
    expect(updateBannerWords('').update).toBe('Update');
  });
});
