import { describe, expect, it } from 'vitest';
import { rowMatches, searchable, topicGroups, topicState, type TopicRow } from './topics-page';

const row = (slug: string, over: Partial<TopicRow> = {}): TopicRow => ({
  slug, name: slug, href: `/${slug}/`, domain: 'governance', updated: '2026-12-20', state: 'live', activity: 10, ...over,
});

describe('the list of topics', () => {
  it('a historical topic, or one past its end date, is closed; a frozen one is paused, not closed', () => {
    const day = '2026-12-22';
    expect(topicState({ slug: 'x', status: 'active', temporal: 'live' }, day)).toBe('live');
    expect(topicState({ slug: 'x', status: 'active', temporal: 'historical' }, day)).toBe('closed');
    // A country's file covers its history and the news of today.
    expect(topicState({ slug: 'france', country: 'FR', status: 'active', temporal: 'historical' }, day)).toBe('live');
    expect(topicState({ slug: 'x', status: 'active', temporal: 'live', endDate: '2026-12-01' }, day)).toBe('closed');
    expect(topicState({ slug: 'x', status: 'active', temporal: 'live', endDate: '2027-01-01' }, day)).toBe('live');
    expect(topicState({ slug: 'x', status: 'active', temporal: 'live', frozen: { since: '2026-11-01' } }, day)).toBe('paused');
    expect(topicState({ slug: 'x', status: 'archived', temporal: 'live' }, day)).toBe('archived');
  });

  it('groups open topics by field, the busiest first, and leaves out empty groups', () => {
    const groups = topicGroups([
      row('quiet', { activity: 3 }), row('busy', { activity: 80 }), row('paused', { state: 'paused', activity: 1 }),
      row('war', { domain: 'conflict' }), row('new-field', { domain: 'sports' }),
      row('b-old', { state: 'closed', domain: 'conflict' }), row('a-old', { state: 'closed' }),
    ], 'en');
    expect(groups.map((g) => g.id)).toEqual(['conflict', 'governance', 'sports', 'closed']);
    expect(groups[1].rows.map((r) => r.slug)).toEqual(['busy', 'quiet', 'paused']);
    expect(groups[3].rows.map((r) => r.slug)).toEqual(['a-old', 'b-old']);
  });

  it('the filter forgives accents and wants every word', () => {
    const hay = searchable('Líbano lebanon Conflicto Ataque en Beirut');
    expect(rowMatches(hay, 'libano')).toBe(true);
    expect(rowMatches(hay, '  BEIRUT  líbano ')).toBe(true);
    expect(rowMatches(hay, 'libano madrid')).toBe(false);
  });
});
