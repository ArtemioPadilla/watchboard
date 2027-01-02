/**
 * topics-page.ts — `/topics/` and `/es/temas/` (plan 1.4): every topic the site
 * follows, as a list. Until then the only way to see them was the panel beside
 * the globe on the home page. Pure: the page passes the rows in.
 */
import { topicOpen, type FrameConfig } from './page-frame';
import type { Locale } from '../i18n/translations';

export interface TopicRow {
  slug: string;
  name: string;
  icon?: string;
  href: string;
  domain: string;
  region?: string;
  /** What it says today, in the page's language when there is one. */
  headline?: { text: string; lang?: 'en' };
  /** ISO day of the last update. */
  updated: string;
  state: 'live' | 'paused' | 'closed' | 'archived';
  /** Activity index, 0–100. */
  activity: number;
}

export interface TopicGroup { id: string; rows: TopicRow[] }

/** The order of the live groups. A domain not listed here goes after them, by name. */
const DOMAIN_ORDER = ['conflict', 'governance', 'disaster', 'security', 'human-rights', 'economy', 'science', 'space', 'culture'];

export function topicState(t: FrameConfig & { frozen?: unknown }, today: string): TopicRow['state'] {
  if (t.status === 'archived') return 'archived';
  if (!topicOpen(t, today)) return 'closed';
  return t.frozen ? 'paused' : 'live';
}

/**
 * Live topics by domain, the busiest first; the stories that ended are the end
 * of History, whatever their field was, and the archive is last. No empty group.
 */
export function topicGroups(rows: readonly TopicRow[], locale: Locale): TopicGroup[] {
  const byActivity = (a: TopicRow, b: TopicRow): number => b.activity - a.activity || b.updated.localeCompare(a.updated) || a.name.localeCompare(b.name, locale);
  const byName = (a: TopicRow, b: TopicRow): number => a.name.localeCompare(b.name, locale);
  const open = rows.filter((r) => r.state === 'live' || r.state === 'paused');
  const domains = [...new Set(open.map((r) => r.domain))].filter((d) => d !== 'history').sort((a, b) => {
    const [x, y] = [DOMAIN_ORDER.indexOf(a), DOMAIN_ORDER.indexOf(b)];
    return (x < 0 ? 99 : x) - (y < 0 ? 99 : y) || a.localeCompare(b);
  });
  return [
    ...domains.map((d) => ({ id: d, rows: open.filter((r) => r.domain === d).sort(byActivity) })),
    { id: 'history', rows: [...open.filter((r) => r.domain === 'history').sort(byActivity), ...rows.filter((r) => r.state === 'closed').sort(byName)] },
    { id: 'archived', rows: rows.filter((r) => r.state === 'archived').sort(byName) },
  ].filter((g) => g.rows.length > 0);
}

const list = (n: { live: number; closed: number }, open: string, ended: string): string => `${n.live} ${open} ${n.closed} ${ended}`;
/** What the page says, in the four languages: French and Portuguese readers had the English list (31 Dec 2026). */
export const TOPICS_TEXT: Record<Locale, {
  title: string; h1: string; description: (n: { all: number; live: number; closed: number }) => string; lede: (n: { live: number; closed: number }) => string;
  storylines: string; storylinesSay: string; filter: string; example: string; one: string; many: string; meant: readonly [string, string]; search: string; groups: string; archive: string;
  updated: string; paused: string; reviewed: string;
}> = {
  en: {
    title: 'Every topic', h1: 'Topics',
    description: (n) => `The ${n.all} topics Watchboard follows: ${n.live} open and ${n.closed} closed or archived, each with its headline of today and its sources.`,
    lede: (n) => `${list(n, 'open stories and', 'that have ended.')} Each keeps its timeline, its figures and its sources.`,
    storylines: 'Storylines', storylinesSay: ' tell in order the ones that cross several topics.',
    filter: 'Filter by name', example: 'Mexico, Ukraine, climate…', one: '{n} topic', many: '{n} topics', meant: ['Did you mean', '?'], search: 'Search the whole site', groups: 'Groups', archive: 'Archive',
    updated: 'Updated', paused: 'Paused. Updated', reviewed: 'Reviewed',
  },
  es: {
    title: 'Todos los temas', h1: 'Temas',
    description: (n) => `Los ${n.all} temas que sigue Watchboard: ${n.live} abiertos y ${n.closed} cerrados o archivados, cada uno con su titular de hoy y sus fuentes.`,
    lede: (n) => `${list(n, 'historias abiertas y', 'que ya terminaron.')} Cada una guarda su cronología, sus cifras y sus fuentes.`,
    storylines: 'Los hilos', storylinesSay: ' cuentan en orden las que cruzan varios temas.',
    filter: 'Filtrar por nombre', example: 'México, Ucrania, clima…', one: '{n} tema', many: '{n} temas', meant: ['¿Quisiste decir', '?'], search: 'Buscar en todo el sitio', groups: 'Grupos', archive: 'Archivo',
    updated: 'Actualizado', paused: 'En pausa. Actualizado', reviewed: 'Revisado',
  },
  fr: {
    title: 'Tous les sujets', h1: 'Sujets',
    description: (n) => `Les ${n.all} sujets que suit Watchboard : ${n.live} en cours et ${n.closed} terminés ou archivés, chacun avec son titre du jour et ses sources.`,
    lede: (n) => `${list(n, 'histoires en cours et', 'terminées.')} Chacune garde sa chronologie, ses chiffres et ses sources.`,
    storylines: 'Les fils', storylinesSay: ' racontent dans l’ordre celles qui traversent plusieurs sujets.',
    filter: 'Filtrer par nom', example: 'Ukraine, Ebola, climat…', one: '{n} sujet', many: '{n} sujets', meant: ['Vouliez-vous dire', '\u00a0?'], search: 'Chercher sur tout le site', groups: 'Groupes', archive: 'Archives',
    updated: 'Mis à jour le', paused: 'En pause. Mis à jour le', reviewed: 'Vérifié le',
  },
  pt: {
    title: 'Todos os temas', h1: 'Temas',
    description: (n) => `Os ${n.all} temas que o Watchboard acompanha: ${n.live} em curso e ${n.closed} encerrados ou arquivados, cada um com sua manchete de hoje e suas fontes.`,
    lede: (n) => `${list(n, 'histórias em curso e', 'que já terminaram.')} Cada uma guarda sua cronologia, seus números e suas fontes.`,
    storylines: 'Os fios', storylinesSay: ' contam em ordem as que atravessam vários temas.',
    filter: 'Filtrar por nome', example: 'Brasil, Venezuela, clima…', one: '{n} tema', many: '{n} temas', meant: ['Você quis dizer', '?'], search: 'Buscar em todo o site', groups: 'Grupos', archive: 'Arquivo',
    updated: 'Atualizado em', paused: 'Em pausa. Atualizado em', reviewed: 'Revisado em',
  },
};
