import { describe, expect, it } from 'vitest';
import { DomainSchema, RegionSchema } from './tracker-config';
import { areaFollowed, areasOf, FIELDS, REGIONS, interestTopics, toggleArea, type AreaTopic } from './areas';

const t = (slug: string, domain: string, region: string, open = true): AreaTopic => ({ slug, domain, region, open });
const topics = [
  t('gaza', 'conflict', 'middle-east'), t('yemen', 'conflict', 'middle-east'), t('ukraine', 'conflict', 'europe'),
  t('iran', 'governance', 'middle-east'), t('mrna', 'science', 'global'), t('waterloo', 'conflict', 'europe', false),
];
const areas = areasOf(topics);
const area = (value: string) => areas.find((a) => a.value === value)!;

describe('areas', () => {
  it('know every field and region of the schema', () => {
    expect(FIELDS).toEqual(DomainSchema.options);
    expect(REGIONS).toEqual(RegionSchema.options);
  });
  it('are the ones with an open topic', () => {
    expect(area('conflict').slugs).toEqual(['gaza', 'yemen', 'ukraine']);
    expect(areas.map((a) => a.value)).not.toContain('space');
  });
  it('choosing one follows its topics, beside what was followed', () => {
    const follows = toggleArea(area('conflict'), ['mrna', 'gaza'], areas);
    expect(follows).toEqual(['mrna', 'gaza', 'yemen', 'ukraine']);
    expect(areaFollowed(area('conflict'), follows)).toBe(true);
    expect(areaFollowed(area('middle-east'), follows)).toBe(false);
  });
  it('leaving one keeps the rest, and what another chosen area has', () => {
    const both = toggleArea(area('middle-east'), toggleArea(area('conflict'), ['mrna'], areas), areas);
    expect(toggleArea(area('middle-east'), both, areas)).toEqual(['mrna', 'gaza', 'yemen', 'ukraine']);
    expect(toggleArea(area('conflict'), ['mrna', 'gaza', 'yemen', 'ukraine'], areas)).toEqual(['mrna']);
  });
  it('turns the interests saved before into topics', () => {
    expect(interestTopics('{"domains":["science"],"regions":["europe"]}', areas)).toEqual(['mrna', 'ukraine']);
    for (const raw of [null, 'no', '{}', '[]']) expect(interestTopics(raw, areas)).toEqual([]);
  });
});
