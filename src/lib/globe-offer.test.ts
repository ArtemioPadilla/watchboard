import { describe, expect, it } from 'vitest';
import { globeOffered, globePlaceCount, MIN_GLOBE_PLACES } from './globe-offer';
import { loadTrackerConfig } from './tracker-registry';
import { loadTrackerData } from './data';

const places = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `p${i}` }));

describe('globeOffered', () => {
  it('needs the globe enabled', () => {
    expect(globeOffered({}, { mapPoints: places(50) })).toBe(false);
    expect(globeOffered({ globe: { enabled: false } }, { mapPoints: places(50) })).toBe(false);
  });

  it('needs at least MIN_GLOBE_PLACES places', () => {
    const on = { globe: { enabled: true } };
    expect(globeOffered(on, { mapPoints: places(MIN_GLOBE_PLACES - 1) })).toBe(false);
    expect(globeOffered(on, { mapPoints: places(MIN_GLOBE_PLACES) })).toBe(true);
    expect(globeOffered(on, {})).toBe(false);
  });

  it('counts lines as places', () => {
    expect(globePlaceCount({ mapPoints: places(2), mapLines: places(3) })).toBe(5);
    expect(globeOffered({ globe: { enabled: true } }, { mapLines: places(5) })).toBe(true);
  });

  it('on the corpus: an empty tracker gets no 3D button, a busy one does', () => {
    const empty = loadTrackerConfig('sara-duterte-impeachment');
    const busy = loadTrackerConfig('iran-conflict');
    expect(empty?.globe?.enabled).toBe(true);
    expect(globeOffered(empty!, loadTrackerData(empty!.slug, empty!.eraLabel))).toBe(false);
    expect(globeOffered(busy!, loadTrackerData(busy!.slug, busy!.eraLabel))).toBe(true);
  });
});
