import { describe, expect, it } from 'vitest';
import { harmCounts, heroStatus, ownContradiction } from '../scripts/check-hero-freshness';
import { heroFromEvents, type HeroSource } from '../scripts/settle-heroes';

const ev = (o: Partial<HeroSource>): HeroSource => ({ id: 'e', day: '2026-12-22', title: 'Police raid 15 targets over a plot against the inauguration', detail: 'Police searched 15 targets across Brazil on Tuesday over a suspected plot against the inauguration. Nobody was hurt.', tier: 2, outlets: 3, unverified: false, ...o });
const today = '2026-12-24';

describe('headline and summary count the same (audit h1b 19)', () => {
  it('reads the counts in words and digits, before or after the verb', () => {
    expect(harmCounts('Russian attacks kill seven, injure at least 88')).toEqual({ killed: [7], injured: [88] });
    expect(harmCounts('Death toll rises to 54; 1,200 people were injured')).toEqual({ killed: [54], injured: [1200] });
  });
  it('88 injured above and 71 below is a contradiction; one number is not', () => {
    const s = 'Russian attacks killed seven people and injured 71 in a day.';
    expect(ownContradiction('Russian attacks kill seven, injure at least 88 in a day', s)).toContain('88 injured');
    expect(ownContradiction('Russian attacks kill seven in a day', s)).toBeNull();
    expect(ownContradiction('Bombing kills at least 27', 'On December 19 killed fighters were counted elsewhere; another strike killed 19.')).toBeNull();
    expect(heroStatus('ukraine-war', { heroHeadline: 'Attacks injure at least 88', heroSubtitle: `${s} Dec 23`, provenance: { generatedAt: '2026-12-23' } }, '2026-12-23', today).stale).toBe(true);
  });
  it('three days behind is the limit', () => {
    const at = (day: string) => heroStatus('x', { heroHeadline: 'a', heroSubtitle: 'b', provenance: { generatedAt: day } }, '2026-12-23', today).stale;
    expect([at('2026-12-20'), at('2026-12-19')]).toEqual([false, true]);
  });
});

describe('the opening text the events give', () => {
  it('takes the title of the event most outlets carry, its day and the next one', () => {
    const hero = heroFromEvents([ev({}), ev({ id: 'f', day: '2026-12-23', title: 'Lula says he will hold the ceremony outdoors, Reuters reports', outlets: 1 })], today)!;
    expect(hero.headline).toBe('Police raid 15 targets over a plot against the inauguration');
    expect(hero.subtitle).toBe('Police searched 15 targets across Brazil on Tuesday over a suspected plot against the inauguration. Nobody was hurt (Dec 22). Also, on Dec 23: Lula says he will hold the ceremony outdoors.');
  });
  it('never opens with what is unverified, unknown to its own text or contradicted by it', () => {
    expect(heroFromEvents([ev({ unverified: true })], today)).toBeNull();
    expect(heroFromEvents([ev({ detail: 'The outlet reports the raid took place in the country this week. Its location has not been verified.' })], today)).toBeNull();
    expect(heroFromEvents([ev({ title: 'Attacks across the country kill seven and injure 88', detail: 'Attacks killed seven people and injured 71 across the country on Tuesday, the authorities said in a statement.' })], today)).toBeNull();
  });
  it('does not stop at an old event when newer ones exist but cannot open', () => {
    expect(heroFromEvents([ev({ day: '2026-12-18' }), ev({ id: 'n', day: '2026-12-23', unverified: true })], today)).toBeNull();
  });
});
