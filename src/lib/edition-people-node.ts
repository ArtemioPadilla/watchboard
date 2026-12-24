/** edition-people-node.ts — the names of an edition with their profiles (edition-people.ts). Build only. */
import type { Locale } from '../i18n/translations';
import type { Edition } from './edition';
import { PEOPLE_MAX, peopleOf } from './edition-people';
import { loadEditions } from './edition-node';
import { entityDescription } from './ontology/entity-description';
import { entityLabel } from './ontology/entity-pages';
import { getEntityPages } from './ontology/entity-pages-node';
import { entityPath } from './ontology/entity-path';
import { pageGraph } from './ontology/page-graph';

/** Only names with a profile: the others have nowhere to go. */
const people = (edition: Edition) => {
  const { eventEntities, catalog } = pageGraph();
  return peopleOf(edition, (tracker, event) => (eventEntities[tracker]?.[event]?.entities ?? []).flatMap((id) => {
    const e = getEntityPages().has(id) ? catalog.get(id) : undefined;
    return e ? [{ id, kind: e.kind }] : [];
  }));
};

export interface PersonLink { id: string; name: string; href: string; description?: string }

export function editionPeople(edition: Edition | undefined, locale: Locale, basePath: string): PersonLink[] {
  if (!edition) return [];
  return people(edition).slice(0, PEOPLE_MAX).map(({ id }) => {
    const page = getEntityPages().get(id)!;
    // Profiles are written in English and Spanish.
    const description = locale === 'en' || locale === 'es' ? entityDescription(page, locale) : undefined;
    return { id, name: entityLabel(page.labels, locale), href: entityPath(id, locale, basePath), ...(description ? { description } : {}) };
  });
}

let latest: { edition: Edition; stories: Map<string, Edition['stories']> } | null | undefined;

/** The stories of the latest edition that name somebody, for their profile. */
export function editionStoriesOf(id: string): { date: string; stories: Edition['stories'] } | null {
  if (latest === undefined) {
    const [edition] = loadEditions();
    latest = edition ? { edition, stories: new Map(people(edition).map((p) => [p.id, p.stories.map((i) => edition.stories[i])])) } : null;
  }
  const stories = latest?.stories.get(id);
  return latest && stories ? { date: latest.edition.date, stories } : null;
}
