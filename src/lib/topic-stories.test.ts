import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { pageFrame } from './page-frame';
import { TOPIC_STORIES, topicStory } from './topic-stories';
import { loadTrackerConfig, loadAllTrackers } from './tracker-registry';

const today = '2026-12-22';
const read = (dir: string): string => readdirSync(dir).map((f) => {
  const p = join(dir, f);
  return statSync(p).isDirectory() ? read(p) : f.endsWith('.json') ? readFileSync(p, 'utf8') : '';
}).join(' ');
/** Thousands written "1,200", "1.200" or "1 200" are one number. */
const bare = (s: string) => s.replace(/(?<=\d)[.,\u00a0\u202f ](?=\d{3}\b)/g, '');
const numbers = (s: string) => bare(s).match(/\d+/g)!.sort();
/** Not in the topic's data: the year the Monroe Doctrine was stated, which its opening needs. */
const KNOWN: Record<string, string[]> = { 'usa-latam-interventions': ['1823'] };

describe('topic-stories.json', () => {
  it.each(Object.keys(TOPIC_STORIES))('%s: a closed story, short, the same in every language, no figure its data lacks', (slug) => {
    expect(pageFrame(loadTrackerConfig(slug)!, today)).toBe('history');
    const { en, es, fr, pt } = TOPIC_STORIES[slug];
    for (const text of [en, es, fr, pt]) {
      expect(text.length).toBeGreaterThan(150);
      expect(text.length).toBeLessThanOrEqual(420);
      expect(numbers(text)).toEqual(numbers(en));
    }
    const data = bare(read(join('trackers', slug, 'data')) + readFileSync(join('trackers', slug, 'tracker.json'), 'utf8'));
    expect(numbers(en).filter((n) => !data.includes(n) && !KNOWN[slug]?.includes(n))).toEqual([]);
  });

  it('says which closed stories have none: those open with their headline, as an open topic does', () => {
    const none = loadAllTrackers().filter((c) => c.status !== 'draft' && pageFrame(c, today) === 'history' && !topicStory(c.slug, 'en')).map((c) => c.slug);
    if (none.length) console.log(`closed stories without an opening text: ${none.join(', ')}`);
    expect(none.length).toBeLessThan(Object.keys(TOPIC_STORIES).length);
  });
});

