import { expect, it } from 'vitest';
import { topicsOfCountry } from './country-topics-node';
import { loadTrackerData } from './data';
import { relatedLinks } from './related-links';
import { resolveEventDate } from './timeline-utils';
import { loadTopicsNow } from './topics-now-node';
import { loadAllTrackers } from './tracker-registry';

const all = loadAllTrackers();
const config = (slug: string) => all.find((t) => t.slug === slug)!;

it('each topic says its newest event with that event\'s own day (plan 4.1)', () => {
  const now = loadTopicsNow();
  for (const slug of ['cancer-breakthroughs', 'mexico', 'bts']) {
    const row = now.find((t) => t.slug === slug)!;
    const told = loadTrackerData(slug).timeline.flatMap((e) => e.events).find((e) => e.title.startsWith(row.headline!))!;
    expect(resolveEventDate(told.year), slug).toBe(row.day);
  }
  // A country hears of itself from the others, never from a topic of another country's life.
  const mexico = now.find((t) => t.slug === 'mexico')!;
  expect(mexico.also && mexico.also.slug).not.toBe('mexico');
  expect(now.find((t) => t.slug === 'bts')!.also).toBeUndefined();
}, 120_000);

it('the page of India links its conflict with Pakistan, and Mexico its politics (plan 4.3)', () => {
  const links = (slug: string) => relatedLinks(config(slug), all, undefined, topicsOfCountry(config(slug)).map((t) => t.slug)).map((l) => l.slug);
  expect(links('india')).toContain('india-pakistan-conflict');
  expect(links('mexico')).toContain('mx-political-history');
  // Without being a country's topic, only what is linked.
  expect(topicsOfCountry(config('bts'))).toEqual([]);
});
