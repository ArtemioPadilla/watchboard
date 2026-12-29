/**
 * page-frame.ts — which of four pages a topic gets (plan 2.4), as
 * map-profile.ts does for its map: a conflict or emergency, a country and its
 * public life, a story that ended, or culture and science. A frame sets the
 * order of the blocks, what they are called, one colour and the page's title.
 *
 * Every topic used to have the war's page: BTS opened with "What changed" over
 * "Who is who", the Second World War with its newest anniversaries before the
 * war itself, and France, with news of yesterday, was labelled "Historical"
 * because its file covers history too.
 *
 * Pure: no I/O. `frame` in tracker.json wins over the rule.
 */
import type { Locale } from '../i18n/translations';
import { countryName } from './country-names';
import { TITLE_MAX } from './seo';
import type { TopicSection } from './topic-view';

export const PAGE_FRAMES = ['conflict', 'country', 'history', 'culture'] as const;
export type PageFrame = (typeof PAGE_FRAMES)[number];

export interface FrameConfig {
  slug: string;
  frame?: PageFrame;
  domain?: string;
  temporal?: string;
  status?: string;
  endDate?: string;
  country?: string;
}

const kebab = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
/** The topic of a country, not of something that happened in it: `france`, `united-states`. */
const isCountry = (c: FrameConfig): boolean => !!c.country && kebab(countryName(c.country)) === c.slug;

export function pageFrame(c: FrameConfig, today: string): PageFrame {
  if (c.frame) return c.frame;
  if (isCountry(c)) return 'country';
  if (c.endDate && c.endDate < today) return 'history';
  if (c.domain === 'culture' || c.domain === 'science' || c.domain === 'space') return 'culture';
  if (c.temporal === 'historical') return 'history';
  if (c.domain === 'governance' || c.domain === 'economy' || c.domain === 'history') return 'country';
  return 'conflict';
}

/** Is the topic still being followed? A country and a science never close; a story does when its file says so. */
export function topicOpen(c: FrameConfig, today: string): boolean {
  if (c.status === 'archived' || (c.endDate && c.endDate < today)) return false;
  const frame = pageFrame(c, today);
  return frame === 'country' || frame === 'culture' || c.temporal !== 'historical';
}

/**
 * The blocks of the page, in the order each frame shows them. `latest` opens
 * the page beside the headline, but in a story that ended: its chapters take
 * that place and it goes last.
 */
export const FRAME_ORDER: Record<PageFrame, readonly TopicSection[]> = {
  conflict: ['latest', 'elsewhere', 'video', 'upcoming', 'storylines', 'map', 'figures', 'casualties', 'timeline', 'claims', 'political', 'economic', 'military'],
  country: ['latest', 'elsewhere', 'video', 'upcoming', 'storylines', 'figures', 'political', 'economic', 'timeline', 'map', 'claims', 'casualties', 'military'],
  // The story first; what was filed since, an anniversary or a trial, at the end.
  history: ['timeline', 'map', 'figures', 'casualties', 'political', 'claims', 'economic', 'military', 'storylines', 'upcoming', 'latest', 'elsewhere', 'video'],
  culture: ['latest', 'elsewhere', 'video', 'upcoming', 'storylines', 'figures', 'timeline', 'political', 'map', 'economic', 'claims', 'casualties', 'military'],
};

type Names = Partial<Record<TopicSection, string>>;
/** What a frame calls a block, where the common name (topic-view.ts) does not fit. */
export const FRAME_NAMES: Record<PageFrame, Record<Locale, Names>> = {
  conflict: {
    en: { timeline: 'How it got here', economic: 'Economic impact' },
    es: { timeline: 'Cómo se llegó aquí', economic: 'Impacto económico' },
    fr: { timeline: 'Comment on en est arrivé là', economic: 'Impact économique' },
    pt: { timeline: 'Como se chegou aqui', economic: 'Impacto econômico' },
  },
  country: {
    en: { timeline: 'History' },
    es: { timeline: 'Historia' },
    fr: { timeline: 'Histoire' },
    pt: { timeline: 'História' },
  },
  history: {
    en: { timeline: 'What happened', political: 'Who was who', claims: 'What is still debated', latest: 'Latest on record' },
    es: { timeline: 'Qué pasó', political: 'Quién fue quién', claims: 'Qué se sigue debatiendo', latest: 'Lo último registrado' },
    fr: { timeline: 'Ce qui s’est passé', political: 'Qui était qui', claims: 'Ce qui fait encore débat', latest: 'Derniers faits enregistrés' },
    pt: { timeline: 'O que aconteceu', political: 'Quem foi quem', claims: 'O que ainda se debate', latest: 'Últimos registros' },
  },
  culture: {
    en: { latest: 'What is new', timeline: 'The story so far', political: 'The people', claims: 'Open questions' },
    es: { latest: 'Novedades', timeline: 'La historia hasta hoy', political: 'Las personas', claims: 'Preguntas abiertas' },
    fr: { latest: 'Les nouveautés', timeline: 'L’histoire jusqu’ici', political: 'Les personnes', claims: 'Questions ouvertes' },
    pt: { latest: 'Novidades', timeline: 'A história até aqui', political: 'As pessoas', claims: 'Perguntas em aberto' },
  },
};

/** What the page offers, as a title says it: only what the topic has. */
const TITLE: Record<PageFrame, Record<Locale, readonly (readonly [TopicSection, string])[]>> = {
  conflict: {
    en: [['latest', 'latest news'], ['map', 'map'], ['timeline', 'timeline']],
    es: [['latest', 'qué está pasando'], ['map', 'mapa'], ['timeline', 'cronología']],
    fr: [['latest', 'ce qui se passe'], ['map', 'carte'], ['timeline', 'chronologie']],
    pt: [['latest', 'o que está acontecendo'], ['map', 'mapa'], ['timeline', 'cronologia']],
  },
  country: {
    en: [['latest', 'latest news'], ['figures', 'key figures'], ['timeline', 'history']],
    es: [['latest', 'qué está pasando'], ['figures', 'cifras'], ['timeline', 'historia']],
    fr: [['latest', 'ce qui se passe'], ['figures', 'chiffres clés'], ['timeline', 'histoire']],
    pt: [['latest', 'o que está acontecendo'], ['figures', 'números'], ['timeline', 'história']],
  },
  history: {
    en: [['timeline', 'timeline'], ['map', 'map'], ['figures', 'key figures']],
    es: [['timeline', 'cronología'], ['map', 'mapa'], ['figures', 'cifras']],
    fr: [['timeline', 'chronologie'], ['map', 'carte'], ['figures', 'chiffres clés']],
    pt: [['timeline', 'cronologia'], ['map', 'mapa'], ['figures', 'números']],
  },
  culture: {
    en: [['latest', 'what is new'], ['figures', 'figures'], ['timeline', 'timeline']],
    es: [['latest', 'novedades'], ['figures', 'cifras'], ['timeline', 'cronología']],
    fr: [['latest', 'les nouveautés'], ['figures', 'chiffres'], ['timeline', 'chronologie']],
    pt: [['latest', 'novidades'], ['figures', 'números'], ['timeline', 'cronologia']],
  },
};

/** "Sudan Conflict: latest news, map and timeline"; a topic no longer followed promises no news. */
export function topicTitle(name: string, frame: PageFrame, open: boolean, sections: readonly TopicSection[], locale: Locale): string {
  const parts = TITLE[open ? frame : 'history'][locale].filter(([s]) => sections.includes(s)).map(([, text]) => text);
  // A long name promises less, so that the title is not cut in the middle.
  for (let n = parts.length; n > 0; n--) {
    const list = new Intl.ListFormat(locale === 'en' ? 'en-GB' : locale, { type: 'conjunction' }).format(parts.slice(0, n));
    const title = `${name}${locale === 'fr' ? ' ' : ''}: ${list}`;
    if (title.length <= TITLE_MAX) return title;
  }
  return name;
}
