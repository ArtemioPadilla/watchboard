import { describe, expect, it } from 'vitest';
import { SourceSchema } from './schemas';
import { firstPublished, isRecent, publishedLabel } from './published-at';

const at = (publishedAt?: string) => ({ publishedAt });

describe('firstPublished', () => {
  it('is the first source of the event’s own day, not an older page cited as background', () => {
    expect(firstPublished([at('2026-12-23T16:25:00Z'), at('2026-12-23T14:10:00Z'), at('2026-12-01T08:00:00Z'), at()], '2026-12-23')).toBe('2026-12-23T14:10:00Z');
    expect(firstPublished([at('2026-12-01T08:00:00Z'), at()], '2026-12-23')).toBeUndefined();
  });
  it('compares instants, whatever their offset', () => expect(firstPublished([at('2026-12-23T10:00:00-05:00'), at('2026-12-23T14:30:00Z')], '2026-12-23')).toBe('2026-12-23T14:30:00Z'));
});

it('shows for 48 hours', () => {
  const now = new Date('2026-12-24T20:00:00Z');
  expect(['2026-12-24T19:00:00Z', '2026-12-22T20:30:00Z', '2026-12-22T19:00:00Z', '2026-12-25T09:00:00Z'].map((x) => isRecent(x, now))).toEqual([true, true, false, false]);
});

it('says the hour, and the day only when it is another one', () => {
  expect(publishedLabel('2026-12-23T14:10:00Z', '2026-12-23', 'es', 'UTC')).toBe('publicado 14:10 UTC');
  expect(publishedLabel('2026-12-24T01:05:00Z', '2026-12-23', 'es', 'UTC')).toBe('publicado 24 dic, 01:05 UTC');
  // The reader in Mexico City: the same instant is still the 23rd.
  expect(publishedLabel('2026-12-24T01:05:00Z', '2026-12-23', 'es', 'America/Mexico_City')).toBe('publicado 19:05');
  expect(publishedLabel('2026-12-24T01:05:00Z', '2026-12-23', 'en', 'UTC')).toBe('published Dec 24, 01:05 UTC');
});

it('a time that is not one is dropped, not the event', () => {
  const s = { name: 'Reuters', tier: 2, url: 'https://www.reuters.com/x' };
  expect(SourceSchema.parse({ ...s, publishedAt: 'this morning' })).toEqual({ ...s, publishedAt: undefined });
  expect(SourceSchema.parse({ ...s, publishedAt: '2026-12-23T14:10:00Z' }).publishedAt).toBe('2026-12-23T14:10:00Z');
});
