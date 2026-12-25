import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { onX, readHistory } from './social-history';

describe('the public record of posts', () => {
  it('reads every record there is, the one without a type included', () => {
    const raw = JSON.parse(readFileSync('public/_social/history.json', 'utf8')) as { type?: string }[];
    expect(raw.some((e) => !e.type)).toBe(true);
    const list = readHistory(raw);
    expect(list).toHaveLength(raw.length);
    for (const e of list) {
      expect(typeof e.type).toBe('string');
      expect(typeof e.cost).toBe('number');
    }
    expect(readHistory(null)).toEqual([]);
  });

  it('tells X from Bluesky', () => {
    expect([onX({ tweetId: '2040190027649728515' }), onX({ tweetId: 'at://did:plc:x/app.bsky.feed.post/1' })]).toEqual([true, false]);
  });
});
