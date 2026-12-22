import { describe, it, expect } from 'vitest';
import { buildNewsSitemap } from './news-sitemap';
import { thinTrackerReason, type SeoIndex, type TrackerSeoEntry } from './seo';

const NOW = new Date('2026-12-19T12:00:00Z');

function entry(slug: string, eventCount: number): TrackerSeoEntry {
  const base = { slug, status: 'active', eventCount, latestEventDate: '2026-12-19', lastmod: '2026-12-19' };
  return { ...base, thin: thinTrackerReason(base, NOW) };
}

const INDEX: SeoIndex = {
  trackers: new Map([['gaza-war', entry('gaza-war', 400)], ['tiny', entry('tiny', 3)]]),
  localizedSlugs: new Set(['gaza-war', 'tiny']),
};

const xml = buildNewsSitemap({
  siteUrl: 'https://watchboard.dev',
  basePath: '/',
  now: NOW,
  index: INDEX,
  trackers: [
    { slug: 'gaza-war', events: [
      { id: 'Talks_Resume', title: 'Talks resume in Cairo & Doha', resolvedDate: '2026-12-18' },
      { id: 'old', title: 'Old news', resolvedDate: '2026-12-01' },
    ] },
    { slug: 'tiny', events: [{ id: 'x', title: 'Thin tracker news', resolvedDate: '2026-12-19' }] },
  ],
});

describe('news sitemap (audit 2026-12-19)', () => {
  it('lists each recent event at its canonical URL, trailing slash included', () => {
    const locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
    expect(locs).toEqual(['https://watchboard.dev/gaza-war/events/2026-12-18-talks-resume/']);
    expect(xml).toContain('<news:title>Talks resume in Cairo &amp; Doha</news:title>');
  });

  it('lists an event with a page in Spanish twice, each in its language', () => {
    const both = buildNewsSitemap({
      siteUrl: 'https://watchboard.dev', basePath: '/', now: NOW, index: { ...INDEX, spanishEvents: new Set(['/gaza-war/events/2026-12-18-talks-resume/']) },
      trackers: [{ slug: 'gaza-war', events: [
        { id: 'talks-resume', title: 'Talks resume', titleEs: 'Se reanudan las pláticas', resolvedDate: '2026-12-18' },
        { id: 'only-title', title: 'Only its title is translated', titleEs: 'Solo su título está traducido', resolvedDate: '2026-12-18' },
      ] }],
    });
    expect([...both.matchAll(/<loc>([^<]+)<[\s\S]*?<news:language>(\w+)<[\s\S]*?<news:title>([^<]+)</g)].map((m) => m.slice(1))).toEqual([
      ['https://watchboard.dev/gaza-war/events/2026-12-18-talks-resume/', 'en', 'Talks resume'],
      ['https://watchboard.dev/es/gaza-war/events/2026-12-18-talks-resume/', 'es', 'Se reanudan las pláticas'],
      ['https://watchboard.dev/gaza-war/events/2026-12-18-only-title/', 'en', 'Only its title is translated'],
    ]);
  });

  it('leaves out events of a thin (noindex) tracker and events older than 48 h', () => {
    expect(xml).not.toContain('/tiny/');
    expect(xml).not.toContain('Old news');
  });
});
