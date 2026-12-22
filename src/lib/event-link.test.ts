import { describe, expect, it, vi } from 'vitest';
import { eventLink, eventRow, eventTitle, spanishPagesOf, stepRow } from './event-link';
import type { StoryStep } from './ontology/story-links';

vi.mock('./seo-index', () => ({ getSeoIndex: () => ({ spanishEvents: new Set(['/gaza-war/events/2026-12-18-talks-resume/']) }) }));
vi.mock('./translation-memory', () => ({
  cachedMemory: (locale: string) => locale,
  lookup: (locale: string, s: string) => (locale === 'es' && s === 'Talks resume' ? 'Se reanudan las pláticas' : undefined),
}));

const ES = { tracker: 'gaza-war', id: 'talks-resume', day: '2026-12-18' };
const EN = { ...ES, id: 'other' };

describe('eventLink', () => {
  it('goes to the Spanish page from a Spanish page, when there is one', () => {
    expect(eventLink(ES, 'es', '/')).toEqual({ href: '/es/gaza-war/events/2026-12-18-talks-resume/' });
    expect(eventLink(ES, 'es', '/wb')).toEqual({ href: '/wb/es/gaza-war/events/2026-12-18-talks-resume/' });
  });
  it('goes to the English page otherwise, and says so outside English', () => {
    expect(eventLink(EN, 'es', '/')).toEqual({ href: '/gaza-war/events/2026-12-18-other/', hreflang: 'en' });
    expect(eventLink(ES, 'fr', '/')).toEqual({ href: '/gaza-war/events/2026-12-18-talks-resume/', hreflang: 'en' });
    expect(eventLink(ES, 'en', '/')).toEqual({ href: '/gaza-war/events/2026-12-18-talks-resume/' });
  });
  it('picks out the events of a topic that have one', () => {
    expect([...spanishPagesOf('gaza-war', [{ id: 'talks-resume', resolvedDate: '2026-12-18' }, { id: 'talks-resume', resolvedDate: '2026-12-19' }])]).toEqual(['talks-resume']);
    expect(spanishPagesOf('other-topic', [{ id: 'talks-resume', resolvedDate: '2026-12-18' }]).size).toBe(0);
  });
});

describe('titles', () => {
  it('come translated when the memory has them, else in English and marked', () => {
    expect(eventTitle('Talks resume', 'es')).toEqual({ text: 'Se reanudan las pláticas' });
    expect(eventTitle('Talks stall', 'es')).toEqual({ text: 'Talks stall', lang: 'en' });
    expect(eventTitle('Talks resume', 'en')).toEqual({ text: 'Talks resume' });
  });
  it('a row of the topic keeps the title its loader gave; a step of a story brings the English one', () => {
    expect(eventRow('gaza-war', { id: 'other', resolvedDate: '2026-12-18', title: 'Other', lang: 'en' }, 'es', '/')).toEqual({ day: '2026-12-18', title: 'Other', lang: 'en', href: '/gaza-war/events/2026-12-18-other/', hreflang: 'en' });
    const step = { tracker: 'gaza-war', event: 'talks-resume', date: '2026-12-18', title: 'Talks resume' } as StoryStep;
    expect(stepRow(step, 'es', '/')).toEqual({ day: '2026-12-18', title: 'Se reanudan las pláticas', href: '/es/gaza-war/events/2026-12-18-talks-resume/' });
  });
});
