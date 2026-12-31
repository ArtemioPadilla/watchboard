/**
 * event-view.ts — what the event page says around the event's own text (plan
 * 3.1): how well sourced it is, why it matters, where it happened and how to
 * cite it, in English and Spanish.
 *
 * Six of ten sessions start on an event page and most used to end there: the
 * page gave the text, a list of sources and nothing about what they are worth
 * (82 % of the recent events cite one). The sentence here says it next to the
 * text, by the same count of independent publishers as the "Unverified" mark
 * (event-verification.ts), over the sources that have a page to open.
 *
 * Pure: no I/O. EventPage.astro draws it; event-page-node.ts loads the data.
 */
import { tierName } from './tier-utils';
import { outletName } from './outlet-name';
import type { Source, TimelineEvent } from './schemas';
import { effectiveTier, READ_FAILURE, sourceOrigin, sourceOrigins } from './event-verification';
import { classifySource, isAggregatorHost, hostOf, speaksForItself, stateAgencyOf } from './source-tiers';
import { splitSentences } from './digest-text';
import { STATIC_MAP_SIZE, viewFor, type StaticMapInput } from './tracker-static-map';
import { encodeViewState } from './view-state';

export type EventLocale = 'en' | 'es';

export const EVENT_TEXT = {
  en: {
    breadcrumb: 'Breadcrumb', openTopic: (n: string) => `Everything on ${n}`,
    why: 'Why it matters', how: 'How we know', sources: 'Sources', noLink: 'source not linked',
    tiers: 'What the source tiers mean', note: 'About these sources', before: 'What came before', next: 'What happened next',
    earlier: (n: string) => `Earlier in ${n}`, later: (n: string) => `Later in ${n}`, now: 'This event',
    where: 'Where it happened', mapLink: 'Open it on the interactive map', mapAlt: (p: string) => `Map of the region, with ${p} marked`,
    more: 'More about', moreAbout: (n: string) => `More about ${n}`, latest: (n: string) => `Latest in ${n}`, all: (n: string) => `All ${n} events`,
    follow: (n: string) => `Follow ${n}`, telegram: 'Telegram channel', rss: 'RSS feed of this topic',
    offices: 'On the day of this event:',
    cite: 'Cite this page', copy: 'Copy', copied: 'Copied', media: 'Pictures and links', watch: 'Watch video', read: 'Read article',
    unverified: 'Unverified', unverifiedTitle: 'High-impact event without a tier 1-2 source or two independent sources',
    confidence: { high: 'high confidence', medium: 'medium confidence', low: 'low confidence' } as Record<string, string>,
    outlet: 'another outlet', institution: 'research body or NGO',
    state: (c: string) => `state outlet (${c})`, stateFunded: (c: string) => `outlet funded by the government of ${c}`,
    covered: (n: number) => (n === 1 ? 'One other outlet reported the same story' : `${n} other outlets reported the same story`), coveredLink: 'see how each told it',
  },
  es: {
    breadcrumb: 'Ruta de navegación', openTopic: (n: string) => `Ver todo sobre ${n}`,
    why: 'Por qué importa', how: 'Cómo lo sabemos', sources: 'Fuentes', noLink: 'fuente sin enlace',
    tiers: 'Qué significan los niveles de fuente', note: 'Sobre estas fuentes', before: 'Qué vino antes', next: 'Qué pasó después',
    earlier: (n: string) => `Antes en ${n}`, later: (n: string) => `Después en ${n}`, now: 'Este evento',
    where: 'Dónde ocurrió', mapLink: 'Abrirlo en el mapa interactivo', mapAlt: (p: string) => `Mapa de la región con ${p} señalado`,
    more: 'Más sobre', moreAbout: (n: string) => `Más sobre ${n}`, latest: (n: string) => `Lo último en ${n}`, all: (n: string) => `Todos los eventos de ${n}`,
    follow: (n: string) => `Seguir ${n}`, telegram: 'Canal de Telegram', rss: 'RSS de este tema (en inglés)',
    offices: 'El día de este evento:',
    cite: 'Citar esta página', copy: 'Copiar', copied: 'Copiado', media: 'Imágenes y enlaces', watch: 'Ver el video', read: 'Leer el artículo',
    unverified: 'Sin verificar', unverifiedTitle: 'Evento de alto impacto sin una fuente de nivel 1-2 ni dos fuentes independientes',
    confidence: { high: 'confianza alta', medium: 'confianza media', low: 'confianza baja' } as Record<string, string>,
    outlet: 'otro medio', institution: 'centro de estudios u ONG',
    state: (c: string) => `medio del Estado (${c})`, stateFunded: (c: string) => `medio financiado por el gobierno (${c})`,
    covered: (n: number) => (n === 1 ? 'Otro medio contó la misma historia' : `Otros ${n} medios contaron la misma historia`), coveredLink: 'ver cómo la contó cada uno',
  },
} as const;

/** The tracker's page, its map and its timeline in the page's language. */
export const topicPath = (slug: string, locale: EventLocale, basePath: string): string => `${basePath}${locale === 'en' ? '' : `${locale}/`}${slug}/`;

export interface Sourcing {
  /** Independent publishers among the sources a reader can open, one name each, best tier first; when none has a link, the ones named. */
  publishers: { name: string; tier: number }[];
  kind: 'none' | 'one' | 'several' | 'weak' | 'unlinked';
  sentence: string;
}


const join = (names: string[], locale: EventLocale): string => {
  try { return new Intl.ListFormat(locale === 'es' ? 'es-MX' : 'en-US', { type: 'conjunction' }).format(names); } catch { return names.join(', '); }
};

type ViewSource = Pick<Source, 'name' | 'url' | 'tier'>;

/**
 * How many independent publishers stand behind the event, in one sentence that
 * says when it is only one. A name without a page is no publisher a reader can
 * check: it is said apart and never counted (half of the history had only names).
 */
export function sourcing(all: readonly ViewSource[], locale: EventLocale, text = ''): Sourcing {
  const linked = all.filter((s) => s.url);
  if (linked.length === all.length) return byPublisher(linked, locale, text);
  const named = byPublisher(all.filter((s) => !s.url), locale, text).publishers;
  if (!linked.length) {
    const names = join(named.slice(0, 4).map((p) => p.name), locale);
    return { publishers: named, kind: 'unlinked', sentence: locale === 'en'
      ? `Recorded as the source: ${names}. No page is linked, so it cannot be checked from here.`
      : `Fuente registrada: ${names}. No hay enlace a ninguna página, así que desde aquí no se puede comprobar.` };
  }
  const s = byPublisher(linked, locale, text);
  const rest = named.filter((n) => !s.publishers.some((p) => p.name === n.name));
  if (!rest.length) return s;
  const names = join(rest.slice(0, 4).map((p) => p.name), locale);
  return { ...s, sentence: `${s.sentence} ${locale === 'en' ? `Also named, without a link: ${names}.` : `También se nombran, sin enlace: ${names}.`}` };
}

/** What a source is, in words: tier 3 is "another outlet" unless the table lists it as a research body or an NGO. */
export function sourceWord(source: ViewSource, locale: EventLocale): string {
  const t = EVENT_TEXT[locale];
  const state = stateAgencyOf(source);
  if (state) {
    const country = new Intl.DisplayNames([locale === 'es' ? 'es-MX' : 'en-US'], { type: 'region' }).of(state.country) ?? state.country;
    return state.funded ? t.stateFunded(country) : t.state(country);
  }
  const tier = effectiveTier(source);
  // Tier 3 is "another outlet or institution": the table knows which of the two.
  return tier !== 3 ? tierName(tier, locale) : classifySource(source).kind === 'institutional' ? t.institution : t.outlet;
}

/** How many of the outlets that carried the story are not among the sources already cited. */
export function otherOutlets(items: readonly { name: string; url: string | null; via?: string }[], sources: readonly ViewSource[]): number {
  const cited = new Set(sources.map((s) => sourceOrigin(s) ?? s.name));
  const names = new Set(sources.map((s) => outletName(s.name).toLowerCase()));
  return new Set(items
    .filter((i) => !names.has(i.name.toLowerCase()))
    .map((i) => sourceOrigin(i.via ? { name: `${i.name} (via Google News)`, url: i.url } : i) ?? i.name)
    .filter((o) => !cited.has(o))).size;
}

/** The publishers among some sources. `text` is what the event says: a state outlet on its own government is that government speaking, not a publisher more. */
function byPublisher(sources: readonly ViewSource[], locale: EventLocale, text: string): Sourcing {
  const byOrigin = new Map<string, { name: string; tier: number; word: string; own: boolean }>();
  const origins = sourceOrigins(sources);
  for (const [i, s] of sources.entries()) {
    const origin = origins[i] ?? s.name;
    const tier = effectiveTier(s);
    const had = byOrigin.get(origin);
    if (!had) byOrigin.set(origin, { name: outletName(s.name), tier, word: sourceWord(s, locale), own: speaksForItself(s, text) });
    else if (tier < had.tier) Object.assign(had, { tier, word: sourceWord(s, locale) });
  }
  const all = [...byOrigin.values()].sort((a, b) => Number(a.own) - Number(b.own) || a.tier - b.tier);
  const publishers = all.map(({ name, tier }) => ({ name, tier }));
  const sound = all.filter((p) => p.tier <= 3 && !p.own);
  const own = all.filter((p) => p.tier <= 3 && p.own);
  const en = locale === 'en';
  const state = !own.length ? '' : en
    ? ` ${join(own.map((p) => p.name), locale)} ${own.length === 1 ? 'belongs to or is paid by' : 'belong to or are paid by'} a government this is about, so ${own.length === 1 ? 'it does' : 'they do'} not count as independent.`
    : ` ${join(own.map((p) => p.name), locale)} ${own.length === 1 ? 'pertenece a un gobierno del que habla la nota, o vive de él: no cuenta' : 'pertenecen a un gobierno del que habla la nota, o viven de él: no cuentan'} como fuente independiente.`;
  if (!all.length) return { publishers, kind: 'none', sentence: en ? 'No source is recorded for this event.' : 'Este evento no tiene ninguna fuente registrada.' };
  if (!sound.length && own.length) return { publishers, kind: 'weak', sentence: (en ? 'No independent source is cited.' : 'No se cita ninguna fuente independiente.') + state };
  if (!sound.length) {
    const names = join(publishers.slice(0, 3).map((p) => p.name), locale);
    return { publishers, kind: 'weak', sentence: en
      ? `The only origin on record is ${names}: a post or an aggregator (tier 4). Take it as unconfirmed.`
      : `El único origen registrado es ${names}: una publicación o un agregador (nivel 4). Tómalo como no confirmado.` };
  }
  if (all.length === 1) {
    const [p] = sound;
    return { publishers, kind: 'one', sentence: en
      ? `Only one source is cited: ${p.name} (tier ${p.tier}, ${p.word}).`
      : `Solo se cita una fuente: ${p.name} (nivel ${p.tier}, ${p.word}).` };
  }
  if (sound.length === 1) {
    const posts = all.length > 1 + own.length;
    return { publishers, kind: 'one', sentence: (en
      ? `One publisher stands behind this: ${sound[0].name} (tier ${sound[0].tier}).${posts ? ' The rest are posts or aggregators (tier 4).' : ''}`
      : `Un solo medio respalda esto: ${sound[0].name} (nivel ${sound[0].tier}).${posts ? ' Lo demás son publicaciones o agregadores (nivel 4).' : ''}`) + state };
  }
  // One list with one "and": "AP, AFP, CNN, France 24 and 1 more".
  const rest = sound.length - 4;
  const names = join([...sound.slice(0, 4).map((p) => p.name), ...(rest > 0 ? [en ? `${rest} more` : `${rest} más`] : [])], locale);
  return { publishers, kind: 'several', sentence: (en
    ? `${sound.length} independent publishers are cited: ${names}.`
    : `Se citan ${sound.length} fuentes independientes: ${names}.`) + state };
}

/**
 * When every link is an aggregator's, the only day on record is the one the
 * item was published: 175 of the 1,258 events of a month, and three of four
 * read by hand had happened earlier.
 */
export function dateNote(sources: readonly ViewSource[], locale: EventLocale): string | undefined {
  if (!sources.length || !sources.every((s) => isAggregatorHost(hostOf(s.url) ?? ''))) return undefined;
  return locale === 'es'
    ? 'La fecha es la del día en que se publicó la nota; el hecho pudo ocurrir antes.'
    : 'The date is the day the report was published; it may have happened earlier.';
}

/**
 * What the claim is, when the pipeline recorded it. `official_claim` is set
 * for anything that rests on one outlet's report too, so the sentence names
 * no authority: it read "It is what an official says" above "authorities have
 * not confirmed it".
 */
export function claimKind(event: Pick<TimelineEvent, 'eventConfidence'>, locale: EventLocale): string | undefined {
  const en = locale === 'en';
  if (event.eventConfidence === 'official_claim') return en ? 'It is what the cited source says, not something independently confirmed.' : 'Es lo que dice la fuente citada, no algo confirmado de forma independiente.';
  if (event.eventConfidence === 'disputed') return en ? 'The parties give different accounts of it.' : 'Las partes dan versiones distintas.';
  return undefined;
}

/** Notes about the run or the tier table: they say nothing about the event. */
const HOUSEKEEPING = /\b(?:allowlist|in the (?:tier )?table|treated as tier|feed summary|aggregator link|tier 4 domain|(?:by|from|in) this (?:job|run|environment|session|entry)|Watchboard|WebFetch|WebSearch|URLs?|HTTP \d{3})\b/i;
const SAYS_NOTHING = /^single[- ](?:outlet|source)(?: report)?\.?$/i;
/** "Two independent Tier-2 outlets report it": the page already counts and grades them. Kept when it also says what is in doubt. */
const GRADES_SOURCES = /\btiers?[- ]?\d\b/i;
const DOUBT = /\b(?:confirm|verif|disput|den(?:y|ies|ied)|claim|differ|conflict(?:ing|s with)|alleg|estimat|unclear|contradict|accus)/i;

/**
 * The pipeline's note on the event (`confidenceReason`), as a reader can use
 * it: the sentences about the claim, without those about the run. A page
 * that could not be opened is said in our words (`unread`), once.
 */
export function sourceNote(reason: string | undefined, locale: EventLocale): { text?: string; unread?: string } {
  const sentences = splitSentences(reason ?? '');
  const kept = sentences.filter((s) => !HOUSEKEEPING.test(s) && !READ_FAILURE.test(s) && !SAYS_NOTHING.test(s.trim()) && (!GRADES_SOURCES.test(s) || DOUBT.test(s)));
  const text = kept.join(' ').trim();
  return {
    ...(text ? { text: /[.!?]["”’)]?$/.test(text) ? text : `${text}.` } : {}),
    ...(sentences.some((s) => READ_FAILURE.test(s)) ? { unread: locale === 'es'
      ? 'No pudimos abrir una de las páginas citadas: esa parte se basa en su titular o en su resumen.'
      : 'We could not open one of the pages cited: that part rests on its headline or its summary.' } : {}),
  };
}

export interface Place { label: string; /** Set when the name stays in English on a page in Spanish. */ lang?: 'en'; lat: number; lon: number }
export interface PlaceView {
  label: string;
  lang?: 'en';
  /** The interactive map there, on that day. */
  href: string;
  /** The topic's map picture and where on it, in percent; absent when the place is off that picture. */
  picture?: { src: string; left: number; top: number };
}

/** Closer than this to the edge of the picture (a share of its side), the marker would say little about where it is. */
const EDGE = 0.04;

/**
 * The place as a mark over the tracker's own map picture (`/maps/{slug}-plain.svg`,
 * the one without a mark of its own), linked to the interactive map there. A worldwide
 * topic's picture shows one region of its own: a place outside it keeps its
 * name and the link.
 */
export function placeView(place: Place | undefined, map: StaticMapInput | undefined, opts: { slug: string; day: string; locale: EventLocale; basePath: string }): PlaceView | undefined {
  if (!place || !map) return undefined;
  const view = viewFor(map);
  const mercY = (lat: number): number => Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));
  let d = place.lon - view.lon0;
  while (d > 180) d -= 360;
  while (d <= -180) d += 360;
  const left = 0.5 + (((d * Math.PI) / 180) * view.k) / STATIC_MAP_SIZE;
  const top = 0.5 - ((mercY(place.lat) - view.y0) * view.k) / STATIC_MAP_SIZE;
  const inside = [left, top].every((v) => v >= EDGE && v <= 1 - EDGE);
  const params = encodeViewState({ lat: place.lat, lon: place.lon, zoom: 8, date: opts.day });
  return {
    label: place.label,
    ...(place.lang ? { lang: place.lang } : {}),
    href: `${topicPath(opts.slug, opts.locale, opts.basePath)}?${params.toString()}#sec-map`,
    ...(inside ? { picture: { src: `${opts.basePath}maps/${opts.slug}-plain.svg`, left: Math.round(left * 1000) / 10, top: Math.round(top * 1000) / 10 } } : {}),
  };
}

export function longDay(day: string, locale: EventLocale): string {
  return new Date(`${day}T12:00:00Z`).toLocaleDateString(locale === 'es' ? 'es-MX' : 'en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' });
}

export function shortDay(day: string, locale: EventLocale): string {
  return new Date(`${day}T12:00:00Z`).toLocaleDateString(locale === 'es' ? 'es-MX' : 'en-US', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' });
}

/** The line a reader pastes into a document: what, who says so, where it was read. */
export function citation(c: { title: string; day: string; url: string; updated?: string; sources: Sourcing; locale: EventLocale }): string {
  const names = join(c.sources.publishers.slice(0, 4).map((p) => p.name), c.locale);
  const updated = c.updated?.slice(0, 10);
  if (c.locale === 'es') return `«${c.title}» (${longDay(c.day, 'es')}). Watchboard${names ? `, a partir de ${names}` : ''}.${updated ? ` Actualizado el ${longDay(updated, 'es')}.` : ''} ${c.url}`;
  return `“${c.title}” (${longDay(c.day, 'en')}). Watchboard${names ? `, citing ${names}` : ''}.${updated ? ` Updated ${longDay(updated, 'en')}.` : ''} ${c.url}`;
}
