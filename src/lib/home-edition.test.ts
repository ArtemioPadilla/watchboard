import { describe, expect, it } from 'vitest';
import type { EditionView } from './edition-view';
import { homeDay, homeEdition, homeTopics } from './home-edition';
import type { TopicRow } from './topics-page';

const story = (n: number, extra = {}) => ({
  n, href: `/t${n}/events/e${n}/`, title: { text: `Title ${n}` }, text: { text: `Text ${n}.` },
  tracker: { name: `Topic ${n}`, href: `/t${n}/` }, day: '2026-12-21',
  sources: [{ name: 'Blog', url: 'https://b.example/x', tier: 3 }, { name: 'UN', url: 'https://un.org/x', tier: 1 }], outlets: '4 outlets carried it', alsoIn: [], ...extra,
});
const view = { date: '2026-12-22', stories: [story(1, { why: { text: 'Because.' } }), story(2), story(3)], latestHref: '/today/' } as unknown as EditionView;

const row = (slug: string, domain: string, activity: number, extra: Partial<TopicRow> = {}): TopicRow =>
  ({ slug, name: slug, href: `/${slug}/`, domain, headline: { text: `${slug} today` }, updated: '2026-12-22', state: 'live', activity, ...extra });

describe('the top of the home page', () => {
  it('gives the edition in its order, with the best source of each story', () => {
    const h = homeEdition(view, 'en', '/');
    expect(h.kind).toBe('edition');
    expect([h.lead, ...h.more].map((s) => s.title.text)).toEqual(['Title 1', 'Title 2', 'Title 3']);
    expect(h.lead).toMatchObject({ href: '/t1/events/e1/', why: { text: 'Because.' }, source: { name: 'UN', tier: 1 } });
    expect(h.allHref).toBe('/today/');
  });

  it('French and Portuguese get the English text marked as such, and their own dashboards', () => {
    const h = homeEdition(view, 'fr', '/');
    expect(h.lead.title).toEqual({ text: 'Title 1', lang: 'en' });
    expect(h.lead.href).toBe('/fr/t1/');
    expect(h.more[0].topic.href).toBe('/fr/t2/');
  });

  it('each title and its reason in their language when the edition has them, without the English paragraph between', () => {
    const local = { ...view, stories: [story(1, { title: { text: 'Title 1', local: { fr: 'Titre : 13 000 morts' } }, why: { text: 'Because.', local: { fr: 'Parce que.' } } }), story(2)] } as unknown as EditionView;
    const h = homeEdition(local, 'fr', '/', (slug) => `fr ${slug}`);
    expect(h.lead).toMatchObject({ title: { text: 'Titre : 13\u202f000 morts' }, why: { text: 'Parce que.' } });
    expect(h.lead.title.lang).toBeUndefined();
    expect(h.lead.text).toBeUndefined();
    expect(homeEdition(local, 'pt', '/').lead).toMatchObject({ title: { text: 'Title 1', lang: 'en' }, text: { lang: 'en' } });
  });

  it('names the day in the language of the page', () => {
    expect(homeDay('2026-12-22', 'en')).toBe('Tuesday, December 22');
    expect(homeDay('2026-12-22', 'es')).toBe('Martes 22 de diciembre');
    expect(homeDay('2026-12-22', 'fr')).toBe('Mardi 22 décembre');
    expect(homeDay('2026-12-22', 'pt')).toBe('Terça-feira, 22 de dezembro');
  });

  it('with no edition, the busiest open topics, one per field first', () => {
    const rows = [row('gaza', 'conflict', 90), row('ukraine', 'conflict', 88), row('mexico', 'governance', 60), row('fusion', 'science', 40), row('old', 'history', 99, { state: 'closed' }), row('mute', 'culture', 95, { headline: undefined })];
    const h = homeTopics(rows, 'es', '/', '/es/temas/')!;
    expect(h.kind).toBe('topics');
    expect([h.lead, ...h.more].map((s) => s.topic.name)).toEqual(['gaza', 'mexico', 'fusion', 'ukraine']);
    expect(h.lead.href).toBe('/es/gaza/');
    expect(homeTopics([], 'es', '/', '/es/temas/')).toBeNull();
  });
});
