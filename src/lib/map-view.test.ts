import { expect, it } from 'vitest';
import { sameView } from './map-view';

it('takes a rounding of a pixel or two for the same view, a drag or a zoom for another', () => {
  const at = { lat: 12.17, lon: 30, zoom: 4 };
  expect(sameView(at, { ...at, lat: 12.27 })).toBe(true);
  expect(sameView(at, { ...at, lat: 14 })).toBe(false);
  expect(sameView(at, { ...at, zoom: 5 })).toBe(false);
  expect(sameView(undefined, at)).toBe(false);
});
