import { describe, it, expect } from 'vitest';
import { movedByLayout, sectionInView, topicTarget } from './topic-client';

describe('topicTarget', () => {
  it('follows the section addresses of the old page', () => {
    expect(topicTarget('#timeline')).toBe('sec-timeline');
    expect(topicTarget('#events')).toBe('sec-latest');
    expect(topicTarget('#casualties')).toBe('sec-humanitarian');
  });
  it('leaves any other id alone', () => {
    expect(topicTarget('#sec-map')).toBe('sec-map');
    expect(topicTarget('#source-tiers')).toBe('source-tiers');
    expect(topicTarget('')).toBeNull();
    expect(topicTarget('#')).toBeNull();
  });
});

describe('sectionInView', () => {
  const tops = [{ id: 'a', top: -900 }, { id: 'b', top: 80 }, { id: 'c', top: 700 }];
  it('is the last section whose top has passed the line', () => {
    expect(sectionInView(tops, 200)).toBe('b');
    expect(sectionInView(tops, 60)).toBe('a');
  });
  it('is none above the first one', () => expect(sectionInView([{ id: 'a', top: 400 }], 200)).toBeNull());
});

describe('movedByLayout', () => {
  it('is what pushes a section down, not a scroll', () => {
    expect(movedByLayout({ top: 900, short: false }, { top: 1400, short: false })).toBe(true);
    expect(movedByLayout({ top: 900, short: false }, { top: 904, short: false })).toBe(false);
  });
  it('is also a page that has grown enough to bring its last section to the top', () => {
    expect(movedByLayout({ top: 5000, short: true }, { top: 5000, short: false })).toBe(true);
    expect(movedByLayout({ top: 5000, short: true }, { top: 5000, short: true })).toBe(false);
  });
});
