/** What a followed topic's row says is what happened on the day it shows (finding h2 6). */
import { beforeAll, describe, expect, it } from 'vitest';
import type { TopicNow } from '../../src/lib/followed-topics';
import { resolveEventDate } from '../../src/lib/timeline-utils';

describe('/api/topics-now.json', () => {
  let topics: TopicNow[];
  let titles: (slug: string) => { id: string; title: string; year: string }[];
  beforeAll(async () => {
    const { loadTopicsNow } = await import('../../src/lib/topics-now-node');
    const { loadTrackerData } = await import('../../src/lib/data');
    const { flattenTimelineEvents } = await import('../../src/lib/timeline-utils');
    topics = loadTopicsNow();
    titles = (slug) => flattenTimelineEvents(loadTrackerData(slug).timeline);
  }, 240_000);

  it('gives the newest event, never a headline written another day', () => {
    for (const slug of ['ukraine-war', 'mexico', 'bts']) {
      const t = topics.find((x) => x.slug === slug)!;
      const told = titles(slug).find((e) => e.title.startsWith(t.headline!))!;
      expect(t.ids, slug).toContain(told.id);
      expect(resolveEventDate(told.year), slug).toBe(t.day);
    }
  });
});
