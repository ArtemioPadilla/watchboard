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
  title: 'The network',
  metaTitle: 'The network: who is in the news with whom — Watchboard',
  metaDescription:
    'Explore how the people, organisations, places and topics Watchboard follows connect: search a name, see its strongest links and open the news behind each one.',
  intro: 'Everything we follow, and the news that ties it. See what grew these days, play the year, or follow one name.',
  method: 'Built from the topics’ own news, without a model: two names are linked only by news that names both, by articles two topics cite, or by a fact both tell.',
  searchLabel: 'Search a name',
  searchPlaceholder: 'Name, place, organisation or topic…',
  searchNoResults: 'Nothing matches.',
  searchLoading: 'Loading the index…',
  startHere: 'Start here',
  viewArcs: 'Story arcs',
  viewNetwork: 'Back to the connections',
  networkLabel: 'Connections of {label}',
  moreConnections: 'See more connections',
  fewerConnections: 'See fewer connections',
  filter: 'Filter',
  searchAnother: 'Search another name',
  filtersLabel: 'Filters',
  topic: 'Subject',
  type: 'Type of event',
  period: 'Period',
  any: 'Any',
  periodAll: 'All time',
  period30d: 'Last 30 days',
  period90d: 'Last 90 days',
  period1y: 'Last year',
  clearFilters: 'Clear filters',
  connections: 'Every connection',
  connectionsNone: 'No connection passes these filters.',
  and: 'and',
  distance: 'Distance',
  distance1: 'Direct',
  distance2: '2 steps',
  distance3: '3 steps',
  distanceFiltered: 'With a filter on, only direct connections are drawn.',
  show: 'Show',
  steps: '{n} steps away',
  stepsApart: '{n} steps apart.',
  stepsOne: 'direct connection',
  wayHint: 'Choose a step to read the news that ties those two:',
  centre: 'Put it in the centre',
  expand: 'Add its connections',
  zoomIn: 'Zoom in',
  zoomOut: 'Zoom out',
  zoomAll: 'See it all',
  canvasHint: 'A thicker line is a stronger tie. Zoom in to read more names.',
  selectHint: 'Press a name in the drawing to see how it is tied to {label}.',
  connectTo: 'How is it connected to…?',
  connectLabel: 'Connected to whom?',
  routesTitle: 'From {a} to {b}',
  routesCount: 'The {n} shortest ways through the news.',
  routesCountOne: 'The shortest way through the news.',
  routesHint: 'A tie means that news names both, not that one caused the other.',
  routesNone: 'There is no way between the two with the kinds you are showing.',
  routesOpen: 'Read the news',
  routesBack: 'Back to the network of {label}',
  pairsHeading: 'How are they connected?',
  whole: 'The whole network',
  wholeBack: 'See it in the whole network',
  wholeCount: '{n} names and topics, {ties} ties, {k} regions. Regions are drawn by the news itself: names that are told together stand together.',
  spanLabel: 'Which days',
  span7d: '7 days',
  span30d: '30 days',
  spanAll: 'All time',
  play: 'Play',
  pause: 'Pause',
  timeLabel: 'The day the window ends on',
  timeHint: 'Size is how much a name was in the news of those days. A line is news that names both. A ring marks what we follow every day.',
  grew: 'What grew the most',
  grewNone: 'Nothing stood out from its usual share.',
  grewNews: '{n} news items in these days',
  why: 'Why',
  onlyInEnglish: 'in English',
  withNow: 'With whom, in these days',
  newsNow: 'Its news in these days',
  quietNow: 'No news names it in these days. The bars show when it does.',
  inMap: 'See it on the map',
  partTime: '{n} names in the news in these days.',
  regionsHeading: 'Regions',
  regionSize: '{n} names',
  region: 'Region',
  subject: 'Subject',
  selection: 'My selection',
  scopeLabel: 'What to look at',
  choose: 'Choose…',
  partCount: '{n} names and topics, {ties} ties between them.',
  mostTied: 'The most connected here',
  backToWhole: 'Back to the whole network',
  mapLabel: 'The network of names and topics',
  mapHint: 'Scroll or use + to move closer: more names appear. Press a region to keep only that part, or a name to see its ties.',
  findLabel: 'Find a name in the network',
  ownNetwork: 'Explore its network',
  pickAdd: 'Add to my selection',
  pickRemove: 'Remove from my selection',
  pickOpen: 'See my selection ({n})',
  pickHint: 'Your names, and those the news ties to two or more of them. Add more from any part of the network.',
  pickTies: 'Ties between your names',
  pickNoTies: 'No news ties them directly.',
  pickBetween: 'Who else ties them',
  pickClear: 'Empty it',
  strongestTies: 'Its strongest ties',
  tiesOf: '{events} news items · {ties} ties',
  newsCount: '{n} news items',
  newsCountOne: '1 news item',
  kindTracker: 'Topic',
  kindHappening: 'Shared fact',
  kindEntity: 'Name',
  group_person: 'People',
  group_group: 'Organisations and groups',
  group_t: 'Topics',
  group_place: 'Countries and places',
  group_h: 'Facts several topics tell',
  kind_person: 'Person',
  kind_organization: 'Organisation',
  kind_armed_group: 'Armed group',
  kind_state: 'Country',
  kind_place: 'Place',
  openEntityPage: 'Read the profile',
  openDashboard: 'Open the topic',
  pairCount: '{n} news items tie them.',
  pairCountOne: 'One news item ties them.',
  pairFact: 'What each topic says of it.',
  pairNone: 'No news item ties them yet: they are linked because one gives context to the other.',
  pairFilteredNone: 'Nothing that ties them passes the filters.',
  close: 'Close',
  evidenceEvents: '{n} news items in common',
  evidenceEventsOne: '1 news item in common',
  evidenceTrackerEvents: '{n} news items in this topic',
  evidenceTrackerEventsOne: '1 news item in this topic',
  evidenceArticles: '{n} articles cited by both',
  evidenceArticlesOne: '1 article cited by both',
  evidenceHappenings: '{n} shared facts',
  evidenceHappeningsOne: '1 shared fact',
  evidenceTrackers: 'told by {n} topics',
  evidenceNamed: 'named in this fact',
  relation_context: 'context',
  relation_predecessor: 'predecessor',
  relation_successor: 'successor',
  relation_continuation: 'continuation',
  relation_component: 'part of this story',
  relation_parallel: 'parallel',
  link_causes: 'led to',
  link_respondsTo: 'responds to',
  countsEntity: '{events} news items in {trackers} topics.',
  countsEntityOne: '{events} news items in one topic.',
  countsTracker: '{events} news items.',
  countsHappening: 'Told by {trackers} topics.',
  latestEvents: 'The latest',
  filteredEvents: 'What passes the filters',
  filteredCount: '{shown} of {total} news items pass the filters.',
  timelineEarlier: '{n} older news items are not shown on the strip.',
  eventsNone: 'No news item passes these filters.',
  unverified: 'Unverified',
  inArc: 'Story arc',
  timeline: 'Over time',
  timelineSummary: '{total} news items from {from} to {to}; busiest {peak} ({peakCount}).',
  arcsIntro:
    'A story arc follows one story across days and topics: an event that responds to or was caused by another, as its own text says, or the same event told by several topics that the story then continues from.',
  arcsForNode: 'Arcs involving {label}',
  arcsAll: 'Recent story arcs',
  arcsNone: 'No story arc involves this name yet.',
  arcSteps: '{n} steps · {trackers} · {from} – {to}',
  arcLinkCauses: 'follows, caused by',
  arcLinkRespondsTo: 'responds to',
  arcLinkHappening: 'same event as',
  arcLinkThread: 'continues',
  arcChoose: 'Other arcs',
  showMore: 'Show more',
  loading: 'Loading…',
  loadError: 'This part could not be loaded. Try again, or browse the index of names.',
  retry: 'Try again',
  entityIndex: 'Every name',
  announce: '{label}: {connections} connections.',
  aiLabel: 'Titles are AI-generated summaries from cited sources.',
  noScript: 'The explorer needs JavaScript. The index lists the same people, groups and places.',
} as const;

export type ExplorerStringKey = keyof typeof EN;

const ES: Record<ExplorerStringKey, string> = {
  title: 'La red',
  metaTitle: 'La red: quién sale con quién en las noticias — Watchboard',
  metaDescription:
    'Explora cómo se conectan las personas, organizaciones, lugares y temas que sigue Watchboard: busca un nombre, mira sus conexiones más fuertes y abre las noticias que hay detrás de cada una.',
  intro: 'Todo lo que seguimos, y las noticias que lo unen. Mira qué creció estos días, reproduce el año o sigue un nombre.',
  method: 'Se arma con las noticias de los temas, sin un modelo: dos nombres se unen solo por noticias que nombran a los dos, por artículos que citan dos temas o por un hecho que cuentan ambos.',
  searchLabel: 'Buscar un nombre',
  searchPlaceholder: 'Nombre, lugar, organización o tema…',
  searchNoResults: 'Nada coincide.',
  searchLoading: 'Cargando el índice…',
  startHere: 'Empieza aquí',
  viewArcs: 'Arcos de historias',
  viewNetwork: 'Volver a las conexiones',
  networkLabel: 'Conexiones de {label}',
  moreConnections: 'Ver más conexiones',
  fewerConnections: 'Ver menos conexiones',
  filter: 'Filtrar',
  searchAnother: 'Buscar otro nombre',
  filtersLabel: 'Filtros',
  topic: 'Asunto',
  type: 'Tipo de evento',
  period: 'Periodo',
  any: 'Cualquiera',
  periodAll: 'Todo',
  period30d: 'Últimos 30 días',
  period90d: 'Últimos 90 días',
  period1y: 'Último año',
  clearFilters: 'Quitar filtros',
  connections: 'Todas las conexiones',
  connectionsNone: 'Ninguna conexión cumple los filtros.',
  and: 'y',
  distance: 'Distancia',
  distance1: 'Directas',
  distance2: '2 pasos',
  distance3: '3 pasos',
  distanceFiltered: 'Con un filtro puesto solo se dibujan las conexiones directas.',
  show: 'Mostrar',
  steps: 'a {n} pasos',
  stepsApart: 'Están a {n} pasos.',
  stepsOne: 'conexión directa',
  wayHint: 'Elige un paso para leer las noticias que unen a esos dos:',
  centre: 'Ponerlo al centro',
  expand: 'Sumar sus conexiones',
  zoomIn: 'Acercar',
  zoomOut: 'Alejar',
  zoomAll: 'Ver todo',
  canvasHint: 'Una línea más gruesa es un lazo más fuerte. Acerca el dibujo para leer más nombres.',
  selectHint: 'Toca un nombre del dibujo para ver cómo se conecta con {label}.',
  connectTo: '¿Cómo se conecta con…?',
  connectLabel: '¿Con quién?',
  routesTitle: 'De {a} a {b}',
  routesCount: 'Los {n} caminos más cortos a través de las noticias.',
  routesCountOne: 'El camino más corto a través de las noticias.',
  routesHint: 'Un lazo significa que hay noticias que nombran a los dos, no que uno haya causado lo otro.',
  routesNone: 'No hay un camino entre los dos con lo que estás mostrando.',
  routesOpen: 'Leer las noticias',
  routesBack: 'Volver a la red de {label}',
  pairsHeading: '¿Cómo se conectan?',
  whole: 'Toda la red',
  wholeBack: 'Verlo en toda la red',
  wholeCount: '{n} nombres y temas, {ties} lazos y {k} regiones. Las regiones las forman las noticias: los nombres que se cuentan juntos quedan juntos.',
  spanLabel: 'Qué días',
  span7d: '7 días',
  span30d: '30 días',
  spanAll: 'Todo',
  play: 'Reproducir',
  pause: 'Pausar',
  timeLabel: 'Último día que se muestra',
  timeHint: 'El tamaño es cuánto salió un nombre en las noticias de esos días. Una línea son noticias que nombran a los dos. El anillo marca lo que seguimos a diario.',
  grew: 'Lo que más creció',
  grewNone: 'Nada se salió de lo habitual.',
  grewNews: '{n} noticias en estos días',
  why: 'Por qué',
  onlyInEnglish: 'en inglés',
  withNow: 'Con quién, en estos días',
  newsNow: 'Sus noticias en estos días',
  quietNow: 'Ninguna noticia lo nombra en estos días. Las barras muestran cuándo sí.',
  inMap: 'Verlo en el mapa',
  partTime: '{n} nombres en las noticias de estos días.',
  regionsHeading: 'Regiones',
  regionSize: '{n} nombres',
  region: 'Región',
  subject: 'Asunto',
  selection: 'Mi selección',
  scopeLabel: 'Qué mirar',
  choose: 'Elegir…',
  partCount: '{n} nombres y temas, {ties} lazos entre ellos.',
  mostTied: 'Los más conectados aquí',
  backToWhole: 'Volver a toda la red',
  mapLabel: 'La red de nombres y temas',
  mapHint: 'Desplázate o usa + para acercarte: aparecen más nombres. Toca una región para quedarte solo con esa parte, o un nombre para ver sus lazos.',
  findLabel: 'Encontrar un nombre en la red',
  ownNetwork: 'Explorar su red',
  pickAdd: 'Sumar a mi selección',
  pickRemove: 'Quitar de mi selección',
  pickOpen: 'Ver mi selección ({n})',
  pickHint: 'Tus nombres, y los que las noticias unen con dos o más de ellos. Suma otros desde cualquier parte de la red.',
  pickTies: 'Lazos entre tus nombres',
  pickNoTies: 'Ninguna noticia los une directamente.',
  pickBetween: 'Quién más los une',
  pickClear: 'Vaciarla',
  strongestTies: 'Sus lazos más fuertes',
  tiesOf: '{events} noticias · {ties} lazos',
  newsCount: '{n} noticias',
  newsCountOne: '1 noticia',
  kindTracker: 'Tema',
  kindHappening: 'Hecho compartido',
  kindEntity: 'Nombre',
  group_person: 'Personas',
  group_group: 'Organizaciones y grupos',
  group_t: 'Temas',
  group_place: 'Países y lugares',
  group_h: 'Hechos que cuentan varios temas',
  kind_person: 'Persona',
  kind_organization: 'Organización',
  kind_armed_group: 'Grupo armado',
  kind_state: 'País',
  kind_place: 'Lugar',
  openEntityPage: 'Leer la ficha',
  openDashboard: 'Abrir el tema',
  pairCount: 'Los unen {n} noticias.',
  pairCountOne: 'Los une una noticia.',
  pairFact: 'Lo que dice de él cada tema.',
  pairNone: 'Todavía no los une ninguna noticia: están ligados porque uno da contexto al otro.',
  pairFilteredNone: 'Nada de lo que los une cumple los filtros.',
  close: 'Cerrar',
  evidenceEvents: '{n} noticias en común',
  evidenceEventsOne: '1 noticia en común',
  evidenceTrackerEvents: '{n} noticias en este tema',
  evidenceTrackerEventsOne: '1 noticia en este tema',
  evidenceArticles: '{n} artículos citados por ambos',
  evidenceArticlesOne: '1 artículo citado por ambos',
  evidenceHappenings: '{n} hechos compartidos',
  evidenceHappeningsOne: '1 hecho compartido',
  evidenceTrackers: 'lo cuentan {n} temas',
  evidenceNamed: 'nombrado en este hecho',
  relation_context: 'contexto',
  relation_predecessor: 'antecesor',
  relation_successor: 'sucesor',
  relation_continuation: 'continuación',
  relation_component: 'parte de esta historia',
  relation_parallel: 'paralelo',
  link_causes: 'llevó a',
  link_respondsTo: 'responde a',
  countsEntity: '{events} noticias en {trackers} temas.',
  countsEntityOne: '{events} noticias en un tema.',
  countsTracker: '{events} noticias.',
  countsHappening: 'Lo cuentan {trackers} temas.',
  latestEvents: 'Lo más reciente',
  filteredEvents: 'Lo que cumple los filtros',
  filteredCount: '{shown} de {total} noticias cumplen los filtros.',
  timelineEarlier: '{n} noticias más antiguas no aparecen en la barra.',
  eventsNone: 'Ninguna noticia cumple los filtros.',
  unverified: 'Sin verificar',
  inArc: 'Arco de historia',
  timeline: 'En el tiempo',
  timelineSummary: '{total} noticias de {from} a {to}; el periodo con más fue {peak} ({peakCount}).',
  arcsIntro:
    'Un arco sigue una historia a lo largo de días y temas: un evento que responde a otro o que otro causó, según su propio texto, o el mismo hecho contado por varios temas que la historia continúa después.',
  arcsForNode: 'Arcos en los que aparece {label}',
  arcsAll: 'Arcos de historias recientes',
  arcsNone: 'Todavía ningún arco incluye este nombre.',
  arcSteps: '{n} pasos · {trackers} · {from} – {to}',
  arcLinkCauses: 'sigue a, causado por',
  arcLinkRespondsTo: 'responde a',
  arcLinkHappening: 'mismo hecho que',
  arcLinkThread: 'continúa',
  arcChoose: 'Otros arcos',
  showMore: 'Ver más',
  loading: 'Cargando…',
  loadError: 'No se pudo cargar esta parte. Vuelve a intentarlo o consulta el índice de nombres.',
  retry: 'Reintentar',
  entityIndex: 'Todos los nombres',
  announce: '{label}: {connections} conexiones.',
  aiLabel: 'Los títulos son resúmenes generados por IA a partir de fuentes citadas.',
  noScript: 'El explorador necesita JavaScript. El índice lista las mismas personas, grupos y lugares.',
};

const TABLE: Record<'en' | 'es', Record<ExplorerStringKey, string>> = { en: EN, es: ES };

/** A string of the explorer; fr/pt fall back to English (the explorer has no fr/pt page). */
export function xs(key: ExplorerStringKey, locale: ExplorerLocale, vars?: Record<string, string | number>): string {
  const table = locale === 'es' ? TABLE.es : TABLE.en;
  let s: string = table[key] ?? EN[key];
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.split(`{${k}}`).join(String(v));
  return s;
}

/** "direct connection", "2 steps away". */
export const stepsText = (n: number, locale: ExplorerLocale): string => (n === 1 ? xs('stepsOne', locale) : xs('steps', locale, { n }));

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

/** The day of a row of the list: the year only when it is not the current one. */
export function formatRowDay(date: string, locale: ExplorerLocale, asOf: string): string {
  const sameYear = date.length === 10 && date.slice(0, 4) === asOf.slice(0, 4);
  return sameYear ? new Date(`${date}T12:00:00Z`).toLocaleDateString(locale === 'es' ? 'es-MX' : 'en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }) : formatDay(date, locale);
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
