/**
 * Story coverage section (W10): what an event page shows under "How this
 * story was covered", rendered from a fixed story through the real
 * component — headings in order, the filter form hidden until its script
 * runs, every outlet listed with tier, region and ownership as text, bars
 * that state their counts, the lean split withheld (with the reason) when
 * fewer than three outlets are rated, headlines quoted verbatim, and the
 * summary's correction history.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { loadRenderers } from 'astro:container';
import { getContainerRenderer } from '@astrojs/react/container-renderer';
import StoryCoverage from '../../src/components/static/StoryCoverage.astro';
import CoveragePage from '../../src/pages/coverage.astro';
import { buildStoryView } from '../../src/lib/coverage/story-view';
import type { CoverageItem, StoryCoverage as Story } from '../../src/lib/coverage/cluster';
import type { OutletRecord } from '../../src/lib/coverage/outlets';

const item = (o: Partial<CoverageItem> & { outlet: string }): CoverageItem => ({ name: o.outlet, url: `https://${o.outlet}.example/a`, headline: null, firstSeen: '2026-12-10T10:00:00Z', publishedAt: null, tier: 2, lang: 'en', country: null, match: 'headline', ...o });
const story: Story = {
  tracker: 'yemen-conflict', eventId: 'e1', date: '2026-12-10', updatedAt: '2026-12-10T14:00:00Z',
  items: [
    item({ outlet: 'reuters', name: 'Reuters', country: 'GB', match: 'cited', headline: 'Houthis say Saudi strikes kill seven in Sanaa' }),
    item({ outlet: 'ap', name: 'AP', country: 'US', headline: 'Saudi strikes on Sanaa kill seven, Houthi media say' }),
    item({ outlet: 'aj', name: 'Al Jazeera', country: 'QA', headline: 'Saudi-led coalition strikes kill seven in Yemen capital' }),
    item({ outlet: 'arab', name: 'The New Arab', country: 'GB', headline: "Yemen's Houthis say Saudi strikes kill seven in Sanaa", tier: 3 }),
  ],
};
const own: Record<string, OutletRecord['ownership']> = { reuters: 'private', ap: 'nonprofit', aj: 'state', arab: 'private' };
const lookup = (i: CoverageItem): OutletRecord => ({ id: i.outlet, name: i.name, domains: [], names: [], country: i.country, language: 'en', ownership: own[i.outlet], wikidata: null, lean: null, origin: 'wikidata' });
const bullets = [
  { id: 'b-old', text: 'Houthi media said the strikes killed five people.', sources: ['https://reuters.example/a'], addedAt: '2026-12-10T11:00:00Z', pipeline: 'hourly-scan', supersededBy: 'b-new' },
  { id: 'b-new', text: 'Houthi media raised the toll to seven, Reuters reports.', sources: ['https://reuters.example/a'], addedAt: '2026-12-10T14:00:00Z', pipeline: 'nightly' },
];

let html = '';
beforeAll(async () => {
  const container = await AstroContainer.create();
  html = await container.renderToString(StoryCoverage as never, { props: { view: buildStoryView(story, bullets, lookup, 'YE'), methodologyHref: '/methodology/#story-coverage' } });
});

describe('StoryCoverage', () => {
  it('has the four anchored sections in order under one h2', () => {
    const ids = [...html.matchAll(/<section id="(coverage-[a-z]+)"/g)].map((m) => m[1]);
    expect(ids).toEqual(['coverage-summary', 'coverage-outlets', 'coverage-breakdown', 'coverage-framing']);
    expect(html.match(/<h2 /g)).toHaveLength(1);
    for (const id of ids) expect(html).toContain(`href="#${id}"`);
  });
  it('lists every outlet with tier, region and ownership in text, filters hidden until the script runs', () => {
    expect(html.match(/<li class="sc-item"/g)).toHaveLength(4);
    expect(html).toMatch(/<form class="sc-filters" data-coverage-filters hidden/);
    expect(html).toContain('>tier 3<');
    // The outlets first, the filters folded after them.
    expect(html.indexOf('data-coverage-tools')).toBeGreaterThan(html.indexOf('data-coverage-list'));
    expect(html).toContain('Middle East &amp; North Africa');
    expect(html).toContain('State-owned or state-run');
    expect(html).toContain('“Saudi-led coalition strikes kill seven in Yemen capital”');
  });
  it('states each bar count in text and withholds the lean split with its reason', () => {
    expect(html).toMatch(/<span class="sc-bar-count"[^>]*>2<span class="sr-only"[^>]*> outlets<\/span>/);
    expect(html).toContain('Not enough rated outlets: 0 of 4');
    expect(html).not.toContain('data-dim="lean"><figcaption>Political lean (as recorded by Wikidata)</figcaption><ul');
  });
  it('shows the current bullet and keeps the corrected one in the history', () => {
    expect(html).toContain('Houthi media raised the toll to seven, Reuters reports.');
    expect(html).toMatch(/<del[^>]*>Houthi media said the strikes killed five people.<\/del>/);
    expect(html).toContain('What changed (2 entries)');
    expect(html).not.toMatch(/undefined|NaN/);
  });
});

describe('/coverage/', () => {
  it('renders with its two lists or their empty states', async () => {
    const container = await AstroContainer.create({ renderers: await loadRenderers([getContainerRenderer()]) });
    const page = await container.renderToString(CoveragePage as never, { request: new Request('https://watchboard.dev/coverage/') });
    expect(page).toMatch(/<h1[^>]*>Story coverage<\/h1>/);
    expect(page).toMatch(/Coverage gaps/);
    expect(page).toMatch(/data-testid="coverage-top-list"|No story with three or more outlets yet/);
  });
});
