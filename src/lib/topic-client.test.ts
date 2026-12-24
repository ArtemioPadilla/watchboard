import { describe, it, expect } from 'vitest';
import { arrivalStep, freshWords, leftBehind, sectionInView, topicTarget } from './topic-client';

describe('topicTarget', () => {
  it('follows the section addresses of the old page', () => {
    expect(topicTarget('#timeline')).toBe('sec-timeline');
    expect(topicTarget('#chapter-3')).toBe('sec-timeline');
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

describe('leftBehind', () => {
  it('lets go of the address of the section the reader scrolled out of', () => {
    expect(leftBehind('#sec-map', 'sec-map', 'sec-latest')).toBe(true);
    expect(leftBehind('#map', 'sec-map', null)).toBe(true);
    expect(leftBehind('#chapter-3', 'sec-timeline', 'sec-political')).toBe(true);
  });
  it('keeps it on the way there, and any other', () => {
    expect(leftBehind('#sec-map', 'sec-latest', 'sec-figures')).toBe(false);
    expect(leftBehind('#sec-map', null, 'sec-map')).toBe(false);
    expect(leftBehind('#source-tiers', 'sec-map', 'sec-latest')).toBe(false);
    expect(leftBehind('', 'sec-map', 'sec-latest')).toBe(false);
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

describe('arrivalStep', () => {
  const at = (goal: number, scrollY: number, was: number, arrived: boolean) => arrivalStep({ goal, at: scrollY, was, arrived });
  it('stays where the section is', () => {
    expect(at(5900, 5903, 5900, false)).toBe('stay');
    expect(at(5960, 5960, 5900, true)).toBe('stay');
  });
  it('corrects the scroll that never got there, short or long, moved page or not', () => {
    expect(at(5966, 6463, 5966, false)).toBe('correct');
    expect(at(5966, 5898, 5898, false)).toBe('correct');
  });
  it('follows a section the page pushed away, and lets go of a reader who went on', () => {
    expect(at(5966, 5898, 5898, true)).toBe('correct');
    expect(at(5966, 7200, 5966, true)).toBe('leave');
  });
});

describe('freshWords', () => {
  const es = { one: '{n} nueva para ti', many: '{n} nuevas para ti', since: 'desde {when}' };
  const now = new Date(2026, 11, 22, 18, 0);
  it('counts one and several, and names the day of the last visit', () => {
    const since = new Date(2026, 11, 18, 9, 12).getTime();
    expect(freshWords({ fresh: ['a'], since }, es, 'es', now)).toEqual({ count: '1 nueva para ti', since: 'desde 18 dic' });
    expect(freshWords({ fresh: ['a', 'b'], since }, { ...es, since: 'since {when}' }, 'en', now)).toEqual({ count: '2 nuevas para ti', since: 'since 18 Dec' });
  });
  it('gives the hour when the last visit was today', () => {
    expect(freshWords({ fresh: ['a'], since: new Date(2026, 11, 22, 9, 12).getTime() }, es, 'es', now).since).toBe('desde 9:12');
  });
});
