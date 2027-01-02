import { expect, it } from 'vitest';
import { flightWindow } from './mission-window';

it('is the flight of a mission that ended, and nothing while it lasts', () => {
  const artemis2 = { launchTime: '2026-04-01T22:35:12Z', splashdownTime: '2026-04-11T00:07:27Z' };
  expect(flightWindow(artemis2, '2026-12-31')).toEqual({ start: '2026-04-01', end: '2026-04-11' });
  expect(flightWindow(artemis2, '2026-04-11')).toBeNull();
  expect(flightWindow(artemis2, '2026-04-05')).toBeNull();
});
