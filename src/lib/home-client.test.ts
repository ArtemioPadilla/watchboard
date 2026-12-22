import { describe, expect, it } from 'vitest';
import { isMapAddress } from './home-client';
import { scrollDelta } from './scroll-within';

describe('the home page in the browser', () => {
  it('opens on the map only for an address of the map', () => {
    expect(isMapAddress({ search: '?tracker=gaza-war', hash: '' })).toBe(true);
    expect(isMapAddress({ search: '?lat=10&lon=20', hash: '' })).toBe(true);
    expect(isMapAddress({ search: '', hash: '#geo' })).toBe(true);
    expect(isMapAddress({ search: '', hash: '' })).toBe(false);
    expect(isMapAddress({ search: '?utm_source=telegram', hash: '' })).toBe(false);
    expect(isMapAddress({ search: '?tracker=gaza-war', hash: '#main-content' })).toBe(false);
  });

  it('scrolls a list only as far as its row needs', () => {
    expect(scrollDelta(10, 40, 100)).toBe(0);
    expect(scrollDelta(-20, 10, 100)).toBe(-20);
    expect(scrollDelta(90, 130, 100)).toBe(30);
    expect(scrollDelta(0, 300, 100)).toBe(0);
    expect(scrollDelta(60, 100, 100, true)).toBe(30);
  });
});
