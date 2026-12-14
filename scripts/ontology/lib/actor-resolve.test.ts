import { describe, expect, it } from 'vitest';
import { initialsOf, kindOf, resolveTerm, termNames, type CachedItem, type ClassDepths, type ResolveChecks } from './actor-resolve';

// Q5 human, Q43229 organization, Q17149090 armed organization, Q486972 settlement, Q1190554 occurrence
const classes: ClassDepths = {
  Q5: { Q5: 0 },
  Qparty: { Q43229: 1 },
  Qterror: { Q17149090: 0, Q43229: 1, Q1190554: 3 },
  Qcity: { Q486972: 1, Q43229: 3 },
  Qdept: { Q43229: 2, Q82794: 3 },
};
const okChecks: ResolveChecks = { countryShare: () => ({ share: 0.6, base: 0.1 }), occursInCorpus: () => true };

describe('kindOf', () => {
  it('takes the nearest root, not the first reachable one', () => {
    expect(kindOf({ p31: ['Qterror', 'Qparty'] }, classes)).toBe('armed_group');
    expect(kindOf({ p31: ['Qcity'] }, classes)).toBe('place');
    expect(kindOf({ p31: ['Qdept'] }, classes)).toBe('organization');
    expect(kindOf({ p31: ['Qunknown'] }, classes)).toBeNull();
  });
});

describe('termNames', () => {
  const isis: CachedItem = { p31: ['Qterror'], sitelinks: 100, labels: { en: 'Islamic State' }, aliases: { en: ['ISIS', 'ISIL'] } };
  const goddess: CachedItem = { p31: ['Qparty'], sitelinks: 100, labels: { en: 'Isis' } };
  it('requires an exact-case alias for an acronym', () => {
    expect(termNames('ISIS', isis, 'armed_group')).toBe('alias');
    expect(termNames('ISIS', goddess, 'organization')).toBeNull();
  });
  it('accepts an acronym that spells the label, ignoring connectors', () => {
    expect(initialsOf('World Health Organization')).toBe('WHO');
    expect(initialsOf('Federal Bureau of Investigation')).toBe('FBI');
    expect(termNames('FDA', { p31: [], sitelinks: 1, labels: { en: 'United States Food and Drug Administration' } }, 'organization')).toBe('alias');
  });
  it('accepts a person surname but not a prefix', () => {
    const bibi: CachedItem = { p31: ['Q5'], sitelinks: 100, labels: { en: 'Benjamin Netanyahu' } };
    expect(termNames('Netanyahu', bibi, 'person')).toBe('surname');
    expect(termNames('Benjamin', bibi, 'person')).toBeNull();
  });
});

describe('resolveTerm', () => {
  const items: Record<string, CachedItem> = {
    Q1: { p31: ['Qcity'], sitelinks: 50, countries: ['Q29'], labels: { en: 'Rubió' } },
    Q2: { p31: ['Q5'], sitelinks: 80, countries: ['Q30'], labels: { en: 'Marco Rubio' } },
    Q3: { p31: ['Qparty'], sitelinks: 3, labels: { en: 'Tiny' } },
    Q4: { p31: ['Qparty'], sitelinks: 90, countries: ['Q30'], labels: { en: 'SpaceX' } },
    Q5x: { p31: ['Qparty'], sitelinks: 90, isClass: true, labels: { en: 'Ministry' } },
  };
  it('skips a homonym whose countries the term events never mention', () => {
    const checks: ResolveChecks = {
      countryShare: (_t, q) => (q.includes('Q29') ? { share: 0.01, base: 0.05 } : { share: 0.7, base: 0.3 }),
      occursInCorpus: () => true,
    };
    const r = resolveTerm('Rubio', ['Q1', 'Q2'], items, classes, checks);
    expect(r.qid).toBe('Q2');
    expect(r.kind).toBe('person');
  });
  it('lets a distinctive exact label through without context', () => {
    const none: ResolveChecks = { countryShare: () => ({ share: 0, base: 0.3 }), occursInCorpus: () => false };
    expect(resolveTerm('SpaceX', ['Q4'], items, classes, none).qid).toBe('Q4');
  });
  it('rejects classes and items below the sitelink bar', () => {
    expect(resolveTerm('Ministry', ['Q5x'], items, classes, okChecks).qid).toBeNull();
    expect(resolveTerm('Tiny', ['Q3'], items, classes, okChecks).qid).toBeNull();
  });
  it('honours a pin', () => {
    expect(resolveTerm('Rubio', ['Q1'], items, classes, okChecks, 'Q2')).toMatchObject({ qid: 'Q2', reason: 'pinned in overrides.json' });
  });
});
