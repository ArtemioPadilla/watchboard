/** topic-names-node.ts — the names of the topics and of the people, places and organisations with a page. Build only. */
import { splitEra } from './chapters';
import { COUNTRY_ALIASES, countryName } from './country-names';
import { loadTrackerData } from './data';
import { localText, topicName } from './local-text';
import { fold } from './match';
import { getEntityPages } from './ontology/entity-pages-node';
import { loadGraph } from './ontology/graph-node';
import { topicById } from './ontology/topics';
import { topicOpen } from './page-frame';
import type { EntityNames, TopicNames } from './topic-names';
import { loadAllTrackers } from './tracker-registry';
import extra from '../data/topic-words.json';

/** Titles in front of a name: "President Zelenskyy" is not another name. */
const TITLE = /^(president|presidente|presidenta|prime minister|general|king|queen|rey|sir|dr|mr|sayyid|senator|sheikh)\b\.?\s*/i;

/** A dozen names say what a person or an organisation is called; the thirteenth is a ministry's letterhead. */
const MAX_NAMES = 12;
const MAX_ALIAS = 50;

/** Each one once, whatever its accents and case. */
export function distinct(names: readonly (string | undefined)[]): string[] {
  const seen = new Set<string>();
  return names.filter((n): n is string => !!n && !seen.has(fold(n)) && !!seen.add(fold(n)));
}

/** Stories that ended answer to "history", which is where /topics/ keeps them. */
const HISTORY = 'historia history histoire história';

/** What an entity is called, its titles and letterheads left out. */
function calledSo(id: string, labels: Partial<Record<string, string>>, catalog: ReturnType<typeof entityCatalog>): string[] {
  const aliases = Object.values(catalog.get(id)?.aliases ?? {}).flatMap((a) => a ?? []).map((a) => a.replace(TITLE, ''));
  return distinct([labels.en, labels.es, labels.fr, labels.pt, ...aliases.filter((a) => a.length <= MAX_ALIAS)]).slice(0, MAX_NAMES);
}
const entityCatalog = () => new Map(loadGraph(process.cwd()).input.entities.map((e) => [e.id, e]));

export function topicNames(now = new Date()): TopicNames[] {
  const catalog = entityCatalog();
  // "México" is an alias of its capital too, and it is another topic's name.
  const taken = new Map(loadAllTrackers().filter((t) => t.status !== 'draft').flatMap((t) => (['en', 'es', 'fr', 'pt'] as const).map((l) => [fold(topicName(t.slug, t.shortName, l)), t.slug] as const)));
  const today = now.toISOString().slice(0, 10);
  return loadAllTrackers().filter((t) => t.status !== 'draft').map((t) => {
    const [es, fr, pt] = (['es', 'fr', 'pt'] as const).map((l) => topicName(t.slug, t.shortName, l));
    const label = Object.fromEntries(Object.entries({ es, fr, pt }).filter(([, n]) => n !== t.shortName));
    const eras = loadTrackerData(t.slug, t.eraLabel).timeline.filter((e) => !e.daily).map((e) => e.era);
    const about = distinct([
      ...(t.topics ?? []).flatMap((id) => Object.values(topicById(id)?.label ?? {})),
      ...(t.country ? [countryName(t.country), ...(COUNTRY_ALIASES[t.country] ?? [])] : []),
      t.state, t.city,
      ...eras.flatMap((e) => [splitEra(e).name, splitEra(localText(e, 'es').text).name]),
      topicOpen(t, today) ? undefined : HISTORY,
    ]);
    const also = (extra as Record<string, string>)[t.slug];
    return {
      slug: t.slug,
      ...(t.icon ? { icon: t.icon } : {}),
      names: distinct([t.shortName, es, fr, pt, t.name, t.slug.replace(/-/g, ' '), ...(t.subject ? calledSo(t.subject, catalog.get(t.subject)?.labels ?? {}, catalog).filter((n) => (taken.get(fold(n)) ?? t.slug) === t.slug) : [])]),
      label,
      ...(also ? { also } : {}),
      about: about.join(' · '),
    };
  });
}

export function entityNames(): EntityNames[] {
  const catalog = entityCatalog();
  // One we follow is found as its topic: twice in a list it is a puzzle.
  const followed = new Set(loadAllTrackers().flatMap((t) => (t.status !== 'draft' && t.subject ? [t.subject] : [])));
  return [...getEntityPages().values()].filter((p) => !followed.has(p.id)).map((p) => {
    const names = calledSo(p.id, p.labels, catalog);
    const es = p.labels.es && p.labels.es !== p.labels.en ? { es: p.labels.es } : {};
    return { id: p.id, kind: p.kind, names, ...es };
  });
}
