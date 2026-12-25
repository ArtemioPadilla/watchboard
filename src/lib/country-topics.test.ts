import { describe, expect, it } from 'vitest';
import { linkedTopics, newestAbout, sameCountry } from './country-topics';
import type { TrackerConfig } from './tracker-config';

const t = (slug: string, country: string | undefined, domain: string, related: string[] = [], status = 'active') =>
  ({ slug, country, domain, status, related: related.map((s) => ({ slug: s, relation: 'context' })) }) as unknown as TrackerConfig;
const india = t('india', 'IN', 'governance');
const all = [india, t('india-pakistan-conflict', 'IN', 'conflict', ['pakistan']), t('pakistan', 'PK', 'governance'), t('indian-cinema', 'IN', 'culture'), t('old-war', 'IN', 'conflict', [], 'archived')];

describe('what others tell of a country', () => {
  it('its own topics of public life, open ones', () => {
    expect(sameCountry(india, all, () => true).map((x) => x.slug)).toEqual(['india-pakistan-conflict']);
    expect(sameCountry(india, all, () => false)).toEqual([]);
  });
  it('and the ones linked in either direction', () => {
    expect(linkedTopics(all[2], all).map((x) => x.slug)).toEqual(['india-pakistan-conflict']);
  });
  it('the newest, but of a linked topic only when it names the country', () => {
    const events: Record<string, { id: string; day: string }[]> = {
      home: [{ id: 'h1', day: '2026-12-20' }],
      linked: [{ id: 'l1', day: '2026-12-23' }, { id: 'l2', day: '2026-12-22' }],
    };
    const eventsOf = (s: string) => events[s] ?? [];
    expect(newestAbout(['home'], ['linked'], eventsOf, (_, id) => id === 'l2')).toEqual({ tracker: 'linked', id: 'l2', day: '2026-12-22' });
    expect(newestAbout(['home'], ['linked'], eventsOf, () => false)?.id).toBe('h1');
    expect(newestAbout([], ['linked'], eventsOf, () => false)).toBeUndefined();
  });
});
