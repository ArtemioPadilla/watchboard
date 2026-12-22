import { describe, expect, it } from 'vitest';
import { eventCardLimit, eventCardPath, eventCardText, type EventCardProps } from './event-card';
import type { FlatEvent } from './timeline-utils';
import type { TrackerConfig } from './tracker-config';

const config = { slug: 'iran-conflict', name: 'Iran Conflict Tracker', shortName: 'Iran Conflict' } as TrackerConfig;
const event = { id: 'Two_ships', resolvedDate: '2026-12-20', title: 'Two ships hit', sources: [{ name: 'a', tier: 2 }, { name: 'b', tier: 4 }, { name: 'c', tier: 2 }] } as unknown as FlatEvent;
const card = (over: Partial<EventCardProps> = {}) => eventCardText({ config, event, locale: 'en', ...over });

describe('eventCardText', () => {
  it('speaks the language of the page that names the card', () => {
    expect(card()).toEqual({ topic: 'Iran Conflict', day: 'Dec 20, 2026', headline: 'Two ships hit', tiers: [{ tier: 2, name: 'major outlet' }, { tier: 4, name: 'unverified origin' }] });
    expect(card({ locale: 'es', event: { ...event, title: 'Dos barcos alcanzados' } })).toEqual({
      topic: 'Conflicto con Irán', day: '20 dic 2026', headline: 'Dos barcos alcanzados', tiers: [{ tier: 2, name: 'medio principal' }, { tier: 4, name: 'origen sin verificar' }],
    });
  });
  it('cuts a very long headline at a word', () => {
    const { headline } = card({ event: { ...event, title: 'palabra '.repeat(40) } });
    expect(headline).toMatch(/^(palabra )+palabra…$/);
    expect(headline.length).toBeLessThanOrEqual(190);
  });
});

it('the Spanish card sits under /og/es/', () => {
  expect(eventCardPath('iran-conflict', event, 'en')).toBe('/og/iran-conflict/2026-12-20-two-ships.png');
  expect(eventCardPath('iran-conflict', event, 'es')).toBe('/og/es/iran-conflict/2026-12-20-two-ships.png');
});

it('OG_EVENT_LIMIT caps the cards of a topic; unset or nonsense is no cap', () => {
  expect(eventCardLimit('0')).toBe(0);
  expect(eventCardLimit('2')).toBe(2);
  expect(eventCardLimit('')).toBe(Infinity);
  expect(eventCardLimit('many')).toBe(Infinity);
});
