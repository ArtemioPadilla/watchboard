import { describe, expect, it } from 'vitest';
import { orderFrom, ordered } from './storyline-order';

describe('the order of a storyline', () => {
  it('is oldest first unless the reader chose the newest', () => {
    expect([orderFrom(null), orderFrom('x'), orderFrom('newest')]).toEqual(['oldest', 'oldest', 'newest']);
  });
  it('turns the steps around and back by their numbers', () => {
    const newest = ordered([1, 2, 3], (n) => n, 'newest');
    expect(newest).toEqual([3, 2, 1]);
    expect(ordered(newest, (n) => n, 'oldest')).toEqual([1, 2, 3]);
  });
});
