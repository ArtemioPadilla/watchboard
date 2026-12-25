import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { localCategories, localText, localValue, topicName } from './local-text';
import { groupByFamily } from './map-style';
import { TRACKER_NAMES_ES } from './tracker-names-es';

const topics = readdirSync('trackers').flatMap((slug) => {
  try { return [JSON.parse(readFileSync(`trackers/${slug}/tracker.json`, 'utf8')) as { slug: string; shortName: string; status: string; map?: { categories?: { id: string; label: string; color: string }[] } }]; } catch { return []; }
}).filter((t) => t.status !== 'draft');

describe('localText', () => {
  it('an English page, a translated file and a text without words come back as they are', () => {
    expect(localText('Casualties', 'en')).toEqual({ text: 'Casualties' });
    expect(localText('Víctimas civiles', 'es', false)).toEqual({ text: 'Víctimas civiles' });
    expect(localText('1,200', 'es')).toEqual({ text: '1,200' });
    expect(localText('Casualties', undefined)).toEqual({ text: 'Casualties' });
  });

  it('the memory translates it; what it does not hold stays in English and says so', () => {
    expect(localText('Venues Map', 'es')).toEqual({ text: 'Mapa de sedes' });
    expect(localText('The zzyzx committee has not met since June', 'es')).toEqual({ text: 'The zzyzx committee has not met since June', lang: 'en' });
  });
});

describe('localValue', () => {
  it('by the rules when the memory has no figure, and left alone when it has no words', () => {
    expect(localValue('$145 billion', 'es')).toEqual({ text: 'US$145,000 M' });
    expect(localValue('+1,299 ha', 'es')).toEqual({ text: '+1,299 ha' });
    // The same figure is written another way: 1,299 is one comma three in French.
    expect(localValue('+1,299 ha', 'fr')).toEqual({ text: '+1\u202f299 ha' });
    expect(localValue('2,874', 'pt')).toEqual({ text: '2.874' });
  });
  it('marked where no rule applies', () => {
    expect(localValue('Zzyzx blockade reinstated', 'es')).toEqual({ text: 'Zzyzx blockade reinstated', lang: 'en' });
    expect(localValue('Zzyzx blockade reinstated', 'fr')).toEqual({ text: 'Zzyzx blockade reinstated', lang: 'en' });
    expect(localValue('13 killed', 'fr')).toEqual({ text: '13 morts' });
  });
});

describe('topicName', () => {
  it('the table, else the English name', () => {
    expect(topicName('yemen-conflict', 'Yemen Conflict', 'es')).toBe(TRACKER_NAMES_ES['yemen-conflict']);
    expect(topicName('yemen-conflict', 'Yemen Conflict', 'en')).toBe('Yemen Conflict');
    expect(topicName('zzyzx', 'Zzyzx Shock', 'es')).toBe('Zzyzx Shock');
  });
});

describe('localCategories', () => {
  it('a translated name keeps the family (the shape on the map) of the English one', () => {
    const cats = [{ id: 'c1', label: 'Airstrike', color: '#f00' }, { id: 'c2', label: 'Refugee camp', color: '#0f0' }];
    const es = localCategories(cats, 'es');
    expect(es.map((c) => c.color)).toEqual(['#f00', '#0f0']);
    expect(groupByFamily(es).map((g) => g.family)).toEqual(groupByFamily(cats).map((g) => g.family));
    expect(localCategories(cats, 'en')).toEqual(cats);
  });

  it('two categories of one map never end up with one name', () => {
    const clashes: string[] = [];
    for (const t of topics) {
      const cats = t.map?.categories ?? [];
      if (new Set(cats.map((c) => c.label)).size !== cats.length) continue;
      const es = localCategories(cats, 'es').map((c) => c.label.toLowerCase());
      const twice = es.filter((l, i) => es.indexOf(l) !== i);
      if (twice.length) clashes.push(`${t.slug}: ${twice.join(', ')}`);
    }
    expect(clashes).toEqual([]);
  });
});
