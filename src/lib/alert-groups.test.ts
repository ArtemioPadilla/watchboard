import { describe, expect, it } from 'vitest';
import { alertGroups, alertName, namesApart } from './alert-groups';

const topics = [
  { slug: 'gaza-war', shortName: 'Gaza War', nameEs: 'Guerra en Gaza', nameFr: 'Guerre à Gaza', domain: 'conflict' },
  { slug: 'colombia', shortName: 'Colombia', domain: 'governance' },
  { slug: 'cancer', shortName: 'Cancer', nameEs: 'Cáncer' },
];
const shape = (g: ReturnType<typeof alertGroups>) => g.map((x) => [x.id, ...x.items.map((t) => t.slug)]);

describe('alertGroups', () => {
  it('puts the topic of the page and the chosen ones first, once', () => {
    expect(shape(alertGroups(topics, ['colombia', 'cancer', 'colombia', 'Q79']))).toEqual([['yours', 'colombia', 'cancer'], ['conflict', 'gaza-war']]);
  });
  it('is the list by field when nothing is chosen', () => {
    expect(shape(alertGroups(topics, []))).toEqual([['conflict', 'gaza-war'], ['governance', 'colombia'], ['other', 'cancer']]);
  });
  it('finds a topic by its name in any language', () => {
    expect(shape(alertGroups(topics, ['colombia'], 'guerre'))).toEqual([['found', 'gaza-war']]);
    expect(alertGroups(topics, [], 'zzzq')).toEqual([]);
  });
});

it('names a topic in the language of the page, and keeps only the names that differ', () => {
  expect(topics.map((t) => alertName(t, 'fr'))).toEqual(['Guerre à Gaza', 'Colombia', 'Cancer']);
  expect(namesApart('Cancer', { nameEs: 'Cáncer', nameFr: 'Cancer', namePt: 'Câncer' })).toEqual({ nameEs: 'Cáncer', namePt: 'Câncer' });
});
