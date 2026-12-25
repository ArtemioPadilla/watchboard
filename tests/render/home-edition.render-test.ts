/** The top of the home page as HTML: what a reader has before any script runs (plan 1.5). */
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeAll, describe, expect, it } from 'vitest';
import HomeEdition from '../../src/components/static/HomeEdition.astro';
import Footer from '../../src/components/static/Footer.astro';
import type { HomeLead, HomeStory } from '../../src/lib/home-edition';

const story = (n: number, extra: Partial<HomeStory> = {}): HomeStory => ({
  href: `/es/t${n}/`, title: { text: `Titular ${n}` }, topic: { name: `Tema ${n}`, href: `/es/t${n}/` },
  source: { name: 'Reuters', url: 'https://reuters.com/x', tier: 2 }, ...extra,
});
const data: HomeLead = {
  kind: 'edition', date: '2026-12-22', allHref: '/es/hoy/',
  lead: story(1, { text: { text: 'Lo que pasó.' }, why: { text: 'Lo que cambia.' }, image: { src: 'https://img.example/a.jpg' } }),
  more: [story(2), story(3, { title: { text: 'English title', lang: 'en' } })],
};

let container: AstroContainer;
beforeAll(async () => { container = await AstroContainer.create(); });
const html = (props: Record<string, unknown>) => container.renderToString(HomeEdition, { props, request: new Request('https://watchboard.dev/es/') });

describe('the top of the home page', () => {
  it('says the day, the stories in order and where the rest is', async () => {
    const out = await html({ data, locale: 'es', topicCount: 139 });
    expect(out).toContain('<time datetime="2026-12-22"');
    expect(out).toContain('Martes 22 de diciembre');
    expect(out.indexOf('Titular 1')).toBeLessThan(out.indexOf('Titular 2'));
    expect(out).toContain('Lo que cambia.');
    expect(out).toMatch(/nivel 2/);
    expect(out).toMatch(/href="\/es\/hoy\/"[^>]*>Leer la edición completa/);
    expect(out).toMatch(/href="\/es\/mapa\/"[\s\S]*Ir al mapa de 139 temas/);
    expect(out.match(/<h1/g)).toHaveLength(1);
  });

  it('marks what is in English on a page that is not', async () => {
    const out = await html({ data, locale: 'es', topicCount: 139 });
    expect(out).toMatch(/<h2 class="en-mark" lang="en"[^>]*><a[^>]*>English title/);
    expect(out).not.toMatch(/<h2 class="en-mark" lang="en"[^>]*><a[^>]*>Titular/);
  });

  it('with no edition shows the busiest topics and never a date', async () => {
    const out = await html({ data: { ...data, kind: 'topics', date: undefined, allHref: '/es/temas/' }, locale: 'es', topicCount: 139 });
    expect(out).toContain('Lo último de los temas más activos');
    expect(out).toContain('Ver todos los temas');
    expect(out).not.toContain('<time');
  });

  it('stands with nothing to show', async () => {
    const out = await html({ data: null, locale: 'en', topicCount: 1 });
    expect(out).toContain('href="/map/"');
    expect(out).not.toContain('home-story');
  });

  it('the footer leads to the Spanish pages', async () => {
    const out = await container.renderToString(Footer, { props: { locale: 'es' }, request: new Request('https://watchboard.dev/es/') });
    expect(out).toContain('/es/methodology/');
    expect(out).not.toContain('/social/');
  });
});
