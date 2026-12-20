/**
 * ontology/explorer-i18n.ts — the graph explorer's interface strings, and the
 * "Explore connections" label the entry links on other pages use.
 *
 * Kept beside the explorer rather than in src/i18n/translations.ts so the
 * explorer's strings travel with it. The explorer itself exists in English
 * and Spanish (/graph/, /es/graph/); the entry-link label also has French and
 * Portuguese because the dashboards it sits on exist in those locales.
 */
import type { ExplorerLocale } from './explorer-view';

const EN = {
  title: 'Explore connections',
  metaTitle: 'Explore connections — Watchboard',
  metaDescription:
    'Explore how Watchboard’s trackers, people, organisations, places and shared events connect: search a name, follow the strongest links, filter by topic, event type and period, and follow story arcs across trackers.',
  intro:
    'Search a person, organisation, place or tracker. The explorer shows what it is most connected to, with the evidence behind each link, and its latest events.',
  method:
    'Built from the trackers’ own events and the entity catalog, without a model: a link is drawn only from events that name both ends, articles two trackers cite, or a shared event.',
  searchLabel: 'Search the graph',
  searchPlaceholder: 'Name, place, organisation or tracker…',
  searchNoResults: 'No match in the graph.',
  searchLoading: 'Loading the index…',
  searchHint: 'Type at least two letters.',
  startHere: 'Start here',
  viewNetwork: 'Network',
  viewList: 'List',
  viewArcs: 'Story arcs',
  viewsLabel: 'View',
  filtersLabel: 'Filters',
  topic: 'Topic',
  type: 'Event type',
  period: 'Period',
  any: 'Any',
  periodAll: 'All time',
  period30d: 'Last 30 days',
  period90d: 'Last 90 days',
  period1y: 'Last year',
  clearFilters: 'Clear filters',
  connections: 'Connections',
  connectionsNone: 'No connection matches these filters.',
  canvasHint: 'Click a node to re-centre the explorer on it. Keyboard and screen-reader users: the same connections are listed below.',
  kindTracker: 'Tracker',
  kindHappening: 'Shared event',
  kindEntity: 'Entity',
  groupTrackers: 'Trackers',
  groupEntities: 'People, groups and places',
  groupHappenings: 'Shared events',
  kind_person: 'Person',
  kind_organization: 'Organisation',
  kind_armed_group: 'Armed group',
  kind_state: 'Country',
  kind_place: 'Place',
  focus: 'Focus',
  openPage: 'Open page',
  openEntityPage: 'Entity page',
  openDashboard: 'Open dashboard',
  evidenceEvents: '{n} events in common',
  evidenceEventsOne: '1 event in common',
  evidenceTrackerEvents: '{n} events in this tracker',
  evidenceTrackerEventsOne: '1 event in this tracker',
  evidenceArticles: '{n} articles cited by both',
  evidenceArticlesOne: '1 article cited by both',
  evidenceHappenings: '{n} shared events',
  evidenceHappeningsOne: '1 shared event',
  evidenceTrackers: 'told by {n} trackers',
  evidenceNamed: 'named in this event',
  relation_context: 'context',
  relation_predecessor: 'predecessor',
  relation_successor: 'successor',
  relation_continuation: 'continuation',
  relation_component: 'part of this story',
  relation_parallel: 'parallel',
  link_causes: 'led to',
  link_respondsTo: 'responds to',
  counts: '{events} events · {trackers} trackers · {happenings} shared events',
  countsHappening: '{events} reports in {trackers} trackers',
  currentRole: 'Current role',
  since: 'since {date}',
  latestEvents: 'Latest events',
  latestNote: 'The {shown} newest of {total} events (filters apply to these).',
  timelineEarlier: '{n} older events are not shown on the strip.',
  eventsNone: 'No event matches these filters.',
  englishTitles: '',
  unverified: 'Unverified',
  tier: 'Tier {n}',
  tierNone: 'No source',
  inArc: 'Story arc',
  timeline: 'Events over time',
  timelineSummary: '{total} events from {from} to {to}; busiest {peak} ({peakCount}).',
  arcsIntro:
    'A story arc follows one story across days and trackers: an event that responds to or was caused by another, as its own text says, or the same event told by several trackers that the story then continues from.',
  arcsForNode: 'Arcs involving {label}',
  arcsAll: 'Recent story arcs',
  arcsNone: 'No story arc involves this node yet.',
  arcSteps: '{n} steps · {trackers} · {from} – {to}',
  arcLinkCauses: 'follows, caused by',
  arcLinkRespondsTo: 'responds to',
  arcLinkHappening: 'same event as',
  arcLinkThread: 'continues',
  arcChoose: 'Other arcs',
  showMore: 'Show more',
  loading: 'Loading…',
  loadError: 'This part of the graph could not be loaded. Try again, or browse the entity index.',
  retry: 'Try again',
  entityIndex: 'Entity index',
  announce: '{label}: {connections} connections, {events} events listed.',
  back: 'Back to start',
  aiLabel: 'Event titles are AI-generated summaries from cited sources.',
  noScript: 'The explorer needs JavaScript. The entity index lists the same people, groups and places.',
} as const;

export type ExplorerStringKey = keyof typeof EN;

const ES: Record<ExplorerStringKey, string> = {
  title: 'Explorar conexiones',
  metaTitle: 'Explorar conexiones — Watchboard',
  metaDescription:
    'Explora cómo se conectan los trackers, personas, organizaciones, lugares y hechos compartidos de Watchboard: busca un nombre, sigue los vínculos más fuertes, filtra por tema, tipo de evento y periodo, y sigue los arcos de historias entre trackers.',
  intro:
    'Busca una persona, organización, lugar o tracker. El explorador muestra con qué está más conectado, la evidencia detrás de cada vínculo y sus eventos más recientes.',
  method:
    'Construido con los eventos de los trackers y el catálogo de entidades, sin un modelo: un vínculo solo se traza a partir de eventos que nombran a ambos extremos, artículos que citan dos trackers o un hecho compartido.',
  searchLabel: 'Buscar en el grafo',
  searchPlaceholder: 'Nombre, lugar, organización o tracker…',
  searchNoResults: 'Nada coincide en el grafo.',
  searchLoading: 'Cargando el índice…',
  searchHint: 'Escribe al menos dos letras.',
  startHere: 'Empieza aquí',
  viewNetwork: 'Red',
  viewList: 'Lista',
  viewArcs: 'Arcos de historias',
  viewsLabel: 'Vista',
  filtersLabel: 'Filtros',
  topic: 'Tema',
  type: 'Tipo de evento',
  period: 'Periodo',
  any: 'Cualquiera',
  periodAll: 'Todo',
  period30d: 'Últimos 30 días',
  period90d: 'Últimos 90 días',
  period1y: 'Último año',
  clearFilters: 'Quitar filtros',
  connections: 'Conexiones',
  connectionsNone: 'Ninguna conexión coincide con estos filtros.',
  canvasHint: 'Haz clic en un nodo para centrar el explorador en él. Con teclado o lector de pantalla: las mismas conexiones están en la lista de abajo.',
  kindTracker: 'Tracker',
  kindHappening: 'Hecho compartido',
  kindEntity: 'Entidad',
  groupTrackers: 'Trackers',
  groupEntities: 'Personas, grupos y lugares',
  groupHappenings: 'Hechos compartidos',
  kind_person: 'Persona',
  kind_organization: 'Organización',
  kind_armed_group: 'Grupo armado',
  kind_state: 'País',
  kind_place: 'Lugar',
  focus: 'Centrar',
  openPage: 'Abrir página',
  openEntityPage: 'Página de la entidad',
  openDashboard: 'Abrir el tracker',
  evidenceEvents: '{n} eventos en común',
  evidenceEventsOne: '1 evento en común',
  evidenceTrackerEvents: '{n} eventos en este tracker',
  evidenceTrackerEventsOne: '1 evento en este tracker',
  evidenceArticles: '{n} artículos citados por ambos',
  evidenceArticlesOne: '1 artículo citado por ambos',
  evidenceHappenings: '{n} hechos compartidos',
  evidenceHappeningsOne: '1 hecho compartido',
  evidenceTrackers: 'contado por {n} trackers',
  evidenceNamed: 'nombrado en este hecho',
  relation_context: 'contexto',
  relation_predecessor: 'antecesor',
  relation_successor: 'sucesor',
  relation_continuation: 'continuación',
  relation_component: 'parte de esta historia',
  relation_parallel: 'paralelo',
  link_causes: 'llevó a',
  link_respondsTo: 'responde a',
  counts: '{events} eventos · {trackers} trackers · {happenings} hechos compartidos',
  countsHappening: '{events} relatos en {trackers} trackers',
  currentRole: 'Cargo actual',
  since: 'desde {date}',
  latestEvents: 'Eventos recientes',
  latestNote: 'Los {shown} más recientes de {total} eventos (los filtros se aplican a estos).',
  timelineEarlier: '{n} eventos más antiguos no aparecen en la barra.',
  eventsNone: 'Ningún evento coincide con estos filtros.',
  englishTitles: 'Los títulos de los eventos están en inglés.',
  unverified: 'Sin verificar',
  tier: 'Nivel {n}',
  tierNone: 'Sin fuente',
  inArc: 'Arco de historia',
  timeline: 'Eventos en el tiempo',
  timelineSummary: '{total} eventos de {from} a {to}; el periodo con más fue {peak} ({peakCount}).',
  arcsIntro:
    'Un arco sigue una historia a lo largo de días y trackers: un evento que responde a otro o que otro causó, según su propio texto, o el mismo hecho contado por varios trackers que la historia continúa después.',
  arcsForNode: 'Arcos en los que aparece {label}',
  arcsAll: 'Arcos de historias recientes',
  arcsNone: 'Todavía ningún arco incluye este nodo.',
  arcSteps: '{n} pasos · {trackers} · {from} – {to}',
  arcLinkCauses: 'sigue a, causado por',
  arcLinkRespondsTo: 'responde a',
  arcLinkHappening: 'mismo hecho que',
  arcLinkThread: 'continúa',
  arcChoose: 'Otros arcos',
  showMore: 'Mostrar más',
  loading: 'Cargando…',
  loadError: 'No se pudo cargar esta parte del grafo. Vuelve a intentarlo o consulta el índice de entidades.',
  retry: 'Reintentar',
  entityIndex: 'Índice de entidades',
  announce: '{label}: {connections} conexiones, {events} eventos en la lista.',
  back: 'Volver al inicio',
  aiLabel: 'Los títulos de los eventos son resúmenes generados por IA a partir de fuentes citadas.',
  noScript: 'El explorador necesita JavaScript. El índice de entidades lista las mismas personas, grupos y lugares.',
};

const TABLE: Record<'en' | 'es', Record<ExplorerStringKey, string>> = { en: EN, es: ES };

/** A string of the explorer; fr/pt fall back to English (the explorer has no fr/pt page). */
export function xs(key: ExplorerStringKey, locale: ExplorerLocale, vars?: Record<string, string | number>): string {
  const table = locale === 'es' ? TABLE.es : TABLE.en;
  let s: string = table[key] ?? EN[key];
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.split(`{${k}}`).join(String(v));
  return s;
}

/** The "Explore connections" label of the entry links on dashboards, entity and event pages. */
export function exploreLinkLabel(locale: string): string {
  switch (locale) {
    case 'es':
      return 'Explorar conexiones';
    case 'fr':
      return 'Explorer les connexions';
    case 'pt':
      return 'Explorar conexões';
    default:
      return 'Explore connections';
  }
}

/** What a neighbour's link rests on, in words: "context · 19 articles cited by both · 4 shared events". */
export function evidenceText(
  n: { k: 'e' | 't' | 'h'; ev: { events?: number; sharedArticles?: number | null; sharedHappenings?: number; relation?: string; trackers?: number; link?: string } },
  from: 'e' | 't' | 'h',
  locale: ExplorerLocale,
): string {
  const parts: string[] = [];
  const count = (one: ExplorerStringKey, many: ExplorerStringKey, v: number) => (v === 1 ? xs(one, locale) : xs(many, locale, { n: v.toLocaleString(locale === 'es' ? 'es-MX' : 'en-US') }));
  const { ev } = n;
  if (ev.relation) {
    const key = `relation_${ev.relation}` as ExplorerStringKey;
    parts.push(key in EN ? xs(key, locale) : ev.relation);
  }
  if (ev.link === 'causes' || ev.link === 'respondsTo') parts.push(xs(`link_${ev.link}`, locale));
  if (typeof ev.events === 'number' && ev.events > 0) {
    parts.push(n.k === 't' && from === 'e' ? count('evidenceTrackerEventsOne', 'evidenceTrackerEvents', ev.events) : count('evidenceEventsOne', 'evidenceEvents', ev.events));
  }
  if (typeof ev.sharedArticles === 'number' && ev.sharedArticles > 0) parts.push(count('evidenceArticlesOne', 'evidenceArticles', ev.sharedArticles));
  if (typeof ev.sharedHappenings === 'number' && ev.sharedHappenings > 0) parts.push(count('evidenceHappeningsOne', 'evidenceHappenings', ev.sharedHappenings));
  if (n.k === 'h' && typeof ev.trackers === 'number') parts.push(xs('evidenceTrackers', locale, { n: ev.trackers }));
  if (parts.length === 0 && n.k === 'e' && from === 'h') parts.push(xs('evidenceNamed', locale));
  return parts.join(' · ');
}

/** "Dec 12, 2026" / "12 dic 2026"; the input is YYYY-MM-DD, YYYY-MM or YYYY. */
export function formatDay(date: string, locale: ExplorerLocale): string {
  const intl = locale === 'es' ? 'es-MX' : 'en-US';
  if (/^\d{4}$/.test(date)) return date;
  if (/^\d{4}-\d{2}$/.test(date)) {
    return new Date(`${date}-15T12:00:00Z`).toLocaleDateString(intl, { year: 'numeric', month: 'short', timeZone: 'UTC' });
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return date;
  return new Date(`${date}T12:00:00Z`).toLocaleDateString(intl, { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' });
}
