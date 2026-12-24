/** Dates and hours as a reader meets them (plan 9.2): the hour a source came out on what changed, and no ISO stamp on the /geo/ pages. */
import { beforeAll, describe, expect, it } from 'vitest';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import GeoIndex from '../../src/components/static/GeoIndex.astro';
import PublishedAt from '../../src/components/static/PublishedAt.astro';
import TopicLatest from '../../src/components/static/TopicLatest.astro';

let container: AstroContainer;
beforeAll(async () => { container = await AstroContainer.create(); });
const text = (html: string) => html.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
const hoursAgo = (n: number) => new Date(Date.now() - n * 3_600_000).toISOString().replace(/\.\d+Z$/, 'Z');

describe('when the source came out', () => {
  const at = hoursAgo(3);
  const day = at.slice(0, 10);
  it('is on the row of what changed, in UTC until the page runs', async () => {
    const row = { id: 'e', day, title: 'Basra stops loading', publisher: 'Reuters', sources: [], unverified: false, published: at };
    const html = await container.renderToString(TopicLatest, { props: { slug: 'oil', rows: [{ ...row, href: '/x/' }], locale: 'es', title: 'Qué cambió' } });
    expect(text(html)).toContain(`Reuters · publicado ${at.slice(11, 16)} UTC`);
    expect(html).toContain(`datetime="${at}"`);
  });
  it('is not there after two days, nor when no source gives it', async () => {
    for (const published of [hoursAgo(60), undefined]) expect(text(await container.renderToString(PublishedAt, { props: { at: published, day, locale: 'es' } }))).toBe('');
  });
});

it('/geo/ writes the day of the last update as a person does', async () => {
  const tracker = { slug: 'egypt', shortName: 'Egypt', description: 'x', status: 'active', lastUpdated: '2026-12-23T14:19:55.472Z' };
  const html = await container.renderToString(GeoIndex, { props: { label: 'Africa', trackers: [tracker], childNodes: [], breadcrumb: [] } });
  expect(text(html)).toContain('Updated Dec 23, 2026');
  expect(text(html)).not.toContain('T14:19');
});
