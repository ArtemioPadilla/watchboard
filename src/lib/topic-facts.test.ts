import { describe, expect, it } from 'vitest';
import { compareRows, deathsOf, displacedOf, eventsPerWeek, topicSpan, yearOf, type ComparedTopic, type TopicFacts } from './topic-facts';

const facts = (more: Partial<TopicFacts> = {}): TopicFacts => ({ perWeek: 3.5, events: 1200, newest: { title: { text: 'A strike', es: 'Un ataque' }, day: '2026-12-23' }, ...more });
const deaths = { value: { text: '4,386' }, label: { text: 'Killed in Lebanon', es: 'Muertos en Líbano' }, day: '2026-10-15' };
const topic = (f: TopicFacts, startDate = '2022-02-24', endDate?: string): ComparedTopic => ({ startDate, ...(endDate ? { endDate } : {}), facts: f });
const ids = (r: ReturnType<typeof compareRows>) => r.rows.map((x) => x.id);

describe('compareRows', () => {
  // Plan 3.6: "Ébola + Ucrania: tres cifras de Ébola y «—» en Ucrania".
  it('has no row a topic cannot fill', () => {
    const r = compareRows([topic(facts({ deaths })), topic(facts({ deaths, displaced: deaths }))], 'es');
    expect(ids(r)).toEqual(['deaths', 'perWeek', 'newest', 'size', 'dates']);
    expect(r.shared).toBe(true);
    expect(r.rows[0].cells[0]).toEqual({ text: '4,386', note: { text: 'Muertos en Líbano · 15 oct 2026' } });
    for (const row of r.rows) expect(row.cells).toHaveLength(2);
  });
  it('says when the topics have no figure in common', () => {
    const r = compareRows([topic(facts({ deaths })), topic(facts())], 'en');
    expect(r.shared).toBe(false);
    expect(ids(r)).toEqual(['perWeek', 'newest', 'size', 'dates']);
  });
  it('marks what is still in English', () => {
    const r = compareRows([topic(facts({ newest: { title: { text: 'A strike' }, day: '2026-12-23' } })), topic(facts())], 'es');
    expect(r.rows.find((x) => x.id === 'newest')!.cells.map((c) => c.lang)).toEqual(['en', undefined]);
  });
});

describe('the dates of a topic', () => {
  it('say the year as people do', () => {
    expect(yearOf('0882-01-01', 'es')).toBe('882');
    expect(yearOf('-2070-01-01', 'en')).toBe('2,070 BC');
    expect(topicSpan({ startDate: '0882-01-01' }, 'es')).toBe('desde 882');
    expect(topicSpan({ startDate: '2026-03-02' }, 'en')).toBe('since Mar 2, 2026');
    expect(topicSpan({ startDate: '1914-07-28', endDate: '1918-11-11' }, 'en')).toBe('1914–1918');
  });
});

describe('the figure that counts the dead', () => {
  const k = (label: string, value = '10') => ({ label, value });
  it('is the topic\'s own total, not one side or one attack', () => {
    expect(deathsOf([k('IDF Soldiers Killed (War Total)'), k('Palestinians Killed (Gaza)', '74,944')])?.value).toBe('74,944');
    expect(deathsOf([k('US Cancer Death Rate Decline Since 1991', '34%'), k('Days Since El Mencho Killed', '219')])).toBeUndefined();
    expect(deathsOf([k('Dead Sea Scrolls Manuscripts Identified')])).toBeUndefined();
    expect(deathsOf([k('Killed in the war', 'Active escalation')])).toBeUndefined();
    expect(displacedOf([k('Peak displaced'), k('Internally Displaced Persons', '~1.5M')])?.value).toBe('~1.5M');
  });
});

it('counts events a week over four weeks', () => {
  const now = Date.parse('2026-12-24T12:00:00Z');
  expect(eventsPerWeek(['2026-12-24', '2026-12-20', '2026-12-01', '2026-11-20', '2026-12-30'], now)).toBe(0.8);
  expect(eventsPerWeek([], now)).toBe(0);
});
