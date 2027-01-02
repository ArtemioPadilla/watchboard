/**
 * topic-view.ts — what a topic's page says and in what order (plan 2.1): what
 * is happening, what changed, the map, the figures, then the detail.
 *
 * The page used to open with a one-line headline in 13 px type and seven
 * figures in capitals, and never showed the summary all 139 topics have. On a
 * phone it was a separate app of four tabs that drew nothing until a file of up
 * to several megabytes arrived; three of four visits ended there.
 *
 * Pure: no I/O. TrackerDashboard.astro and the Topic*.astro blocks draw it.
 */
import { changeText, type SplitFigures } from './figures';
import type { KpiItem, Source } from './schemas';
import { MIN_CHAPTERS } from './chapters';
import type { NavSection } from './tracker-config';
import type { FlatEvent } from './timeline-utils';
import { formatDayMonth, navLabel, type Locale } from '../i18n/translations';
import { eventPermalink, spanishBase } from './event-slug';
import { sourceOrigin } from './event-verification';
import { splitSentences } from './digest-text';
import { seriesDateLabel } from './evidence';
import { dataDate } from './figure-date';
import { figureSource } from './figure-source';
import { dataDate as dayLabel, isStaleKpi, type Temporal } from './kpi-freshness';
import { selectLatestEvents } from './latest-events';
import { outletName } from './outlet-name';
import { firstPublished } from './published-at';
import { stateOutlet } from './state-outlet';

/** The blocks of the page; page-frame.ts has the order each kind of topic shows them in. */
export const TOPIC_SECTIONS = ['latest', 'elsewhere', 'video', 'upcoming', 'storylines', 'map', 'figures', 'timeline', 'casualties', 'economic', 'claims', 'political', 'military'] as const;
export type TopicSection = (typeof TOPIC_SECTIONS)[number];

/** Element ids: links across the site and in shared addresses already use them. */
export const SECTION_ANCHOR: Record<TopicSection, string> = {
  latest: 'sec-latest', elsewhere: 'sec-elsewhere', video: 'sec-video', upcoming: 'sec-upcoming', storylines: 'sec-storylines', map: 'sec-map', figures: 'sec-figures', timeline: 'sec-timeline', casualties: 'sec-humanitarian',
  economic: 'sec-economic', claims: 'sec-contested', political: 'sec-political', military: 'sec-military',
};

/** One card of the economy, for a link to it. */
export const econAnchor = (id: string): string => `sec-econ-${id.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}`;

const NAMES: Record<Locale, Record<TopicSection, string>> = {
  en: { latest: 'What changed', elsewhere: 'In other topics', video: 'Video', upcoming: 'What comes next', storylines: 'Storylines', map: 'Map', figures: 'The figures', timeline: 'Timeline', casualties: 'Human toll', economic: 'Economy', claims: 'What is disputed', political: 'Who is who', military: 'Military operations' },
  es: { latest: 'Qué cambió', elsewhere: 'En otros temas', video: 'Video', upcoming: 'Qué viene', storylines: 'Hilos', map: 'Mapa', figures: 'Las cifras', timeline: 'Cronología', casualties: 'Costo humano', economic: 'Economía', claims: 'Qué se discute', political: 'Quién es quién', military: 'Operaciones militares' },
  fr: { latest: 'Ce qui a changé', elsewhere: 'Dans d’autres sujets', video: 'Vidéo', upcoming: 'À venir', storylines: 'Fils', map: 'Carte', figures: 'Les chiffres', timeline: 'Chronologie', casualties: 'Bilan humain', economic: 'Économie', claims: 'Ce qui est contesté', political: 'Qui est qui', military: 'Opérations militaires' },
  pt: { latest: 'O que mudou', elsewhere: 'Em outros temas', video: 'Vídeo', upcoming: 'O que vem', storylines: 'Fios', map: 'Mapa', figures: 'Os números', timeline: 'Cronologia', casualties: 'Custo humano', economic: 'Economia', claims: 'O que se discute', political: 'Quem é quem', military: 'Operações militares' },
};

export const TOPIC_TEXT = {
  en: {
    officesThen: 'Each person with the office they held in this story.',
    sections: 'Sections of this page', readMore: 'Read the rest', more: (n: number) => `Show ${n} more`, earlier: (n: number) => `Earlier figures (${n})`, sources: 'Sources',
    doubt: { yes: 'disputed', heavily: 'heavily disputed', partial: 'partly disputed', evolving: 'still changing' }, unverified: 'Unverified', unverifiedTitle: 'High-impact event without a tier 1-2 source or two independent sources', asOf: 'Checked', dataOf: 'Data', source: 'Source', disputed: 'Disputed figure', why: 'Notes', globe: 'Open in 3D', about: 'About this topic',
    fresh: { one: '{n} new to you', many: '{n} new to you', since: 'since {when}', mark: 'New' }, state: { open: 'Ongoing', paused: 'Paused', closed: 'Historical', archived: 'Archived' }, archivedNote: 'This topic is no longer updated.', latestNone: 'Nothing recorded yet.', ownOpening: 'The newest in English', fresher: 'Newer, in other topics', inEnglish: 'The latest summary, in English', onlyEnglish: '', onlyEnglishBack: '',
  },
  es: {
    officesThen: 'Cada persona, con el cargo que tenía en esta historia.',
    sections: 'Secciones de esta página', readMore: 'Leer el resto', more: (n: number) => `Ver ${n} más`, earlier: (n: number) => `Cifras anteriores (${n})`, sources: 'Fuentes',
    doubt: { yes: 'en disputa', heavily: 'muy disputada', partial: 'disputada en parte', evolving: 'aún cambia' }, unverified: 'Sin verificar', unverifiedTitle: 'Evento de alto impacto sin una fuente de nivel 1-2 ni dos fuentes independientes', asOf: 'Revisado', dataOf: 'Dato', source: 'Fuente', disputed: 'Cifra en disputa', why: 'Notas', globe: 'Abrir en 3D', about: 'Acerca de este tema',
    fresh: { one: '{n} nueva para ti', many: '{n} nuevas para ti', since: 'desde {when}', mark: 'Nueva' }, state: { open: 'En curso', paused: 'En pausa', closed: 'Histórico', archived: 'Archivado' }, archivedNote: 'Este tema ya no se actualiza.', latestNone: 'Todavía no hay nada registrado.', ownOpening: 'Lo más reciente en español', fresher: 'Hay algo más nuevo en otros temas', inEnglish: 'El último resumen, en inglés', onlyEnglish: 'Lo que leías solo está en inglés. Esta es la página de su tema en español.', onlyEnglishBack: 'Volver',
  },
  fr: {
    officesThen: 'Chaque personne, avec la fonction qu’elle occupait dans cette histoire.',
    sections: 'Sections de cette page', readMore: 'Lire la suite', more: (n: number) => `Afficher ${n} de plus`, earlier: (n: number) => `Chiffres antérieurs (${n})`, sources: 'Sources',
    doubt: { yes: 'contesté', heavily: 'très contesté', partial: 'contesté en partie', evolving: 'évolue encore' }, unverified: 'Non vérifié', unverifiedTitle: 'Événement majeur sans source de niveau 1-2 ni deux sources indépendantes', asOf: 'Vérifié', dataOf: 'Donnée', source: 'Source', disputed: 'Chiffre contesté', why: 'Notes', globe: 'Ouvrir en 3D', about: 'À propos de ce sujet',
    fresh: { one: '{n} nouveauté pour vous', many: '{n} nouveautés pour vous', since: 'depuis {when}', mark: 'Nouveau' }, state: { open: 'En cours', paused: 'En pause', closed: 'Historique', archived: 'Archivé' }, archivedNote: 'Ce sujet n’est plus mis à jour.', latestNone: 'Rien d’enregistré pour l’instant.', ownOpening: 'Le plus récent en français', fresher: 'Plus récent, dans d’autres sujets', inEnglish: 'Le dernier résumé, en anglais', onlyEnglish: 'Ce que vous lisiez n’existe qu’en anglais. Voici la page de son sujet en français.', onlyEnglishBack: 'Revenir',
  },
  pt: {
    officesThen: 'Cada pessoa, com o cargo que tinha nesta história.',
    sections: 'Seções desta página', readMore: 'Ler o resto', more: (n: number) => `Mostrar mais ${n}`, earlier: (n: number) => `Números anteriores (${n})`, sources: 'Fontes',
    doubt: { yes: 'contestado', heavily: 'muito contestado', partial: 'contestado em parte', evolving: 'ainda muda' }, unverified: 'Não verificado', unverifiedTitle: 'Evento de alto impacto sem uma fonte de nível 1-2 nem duas fontes independentes', asOf: 'Verificado', dataOf: 'Dado', source: 'Fonte', disputed: 'Número contestado', why: 'Notas', globe: 'Abrir em 3D', about: 'Sobre este tema',
    fresh: { one: '{n} nova para você', many: '{n} novas para você', since: 'desde {when}', mark: 'Nova' }, state: { open: 'Em curso', paused: 'Em pausa', closed: 'Histórico', archived: 'Arquivado' }, archivedNote: 'Este tema não é mais atualizado.', latestNone: 'Ainda não há nada registrado.', ownOpening: 'O mais recente em português', fresher: 'Mais recente, em outros temas', inEnglish: 'O último resumo, em inglês', onlyEnglish: 'O que você lia só existe em inglês. Esta é a página do seu tema em português.', onlyEnglishBack: 'Voltar',
  },
} as const satisfies Record<Locale, unknown>;

const DOMAINS: Record<Locale, Record<string, string>> = {
  en: { conflict: 'Conflict', security: 'Security', governance: 'Government', disaster: 'Disaster', 'human-rights': 'Human rights', science: 'Science', space: 'Space', economy: 'Economy', culture: 'Culture', history: 'History' },
  es: { conflict: 'Conflicto', security: 'Seguridad', governance: 'Gobierno', disaster: 'Desastre', 'human-rights': 'Derechos humanos', science: 'Ciencia', space: 'Espacio', economy: 'Economía', culture: 'Cultura', history: 'Historia' },
  fr: { conflict: 'Conflit', security: 'Sécurité', governance: 'Gouvernance', disaster: 'Catastrophe', 'human-rights': 'Droits humains', science: 'Science', space: 'Espace', economy: 'Économie', culture: 'Culture', history: 'Histoire' },
  pt: { conflict: 'Conflito', security: 'Segurança', governance: 'Governo', disaster: 'Desastre', 'human-rights': 'Direitos humanos', science: 'Ciência', space: 'Espaço', economy: 'Economia', culture: 'Cultura', history: 'História' },
};
const TOPIC_WORD: Record<Locale, string> = { en: 'Topic', es: 'Tema', fr: 'Sujet', pt: 'Tema' };
export const domainName = (domain: string | undefined, locale: Locale): string => DOMAINS[locale][domain ?? ''] ?? TOPIC_WORD[locale];

/** `navSections` ids, as the topics write them (with and without `sec-`). */
const NAV_ID: Record<string, TopicSection> = {
  timeline: 'timeline', map: 'map', kpis: 'figures', military: 'military', humanitarian: 'casualties', casualties: 'casualties',
  economic: 'economic', contested: 'claims', claims: 'claims', political: 'political',
};
/** Labels that say nothing the page's own name does not: a topic keeps only the ones it chose ("Members", "Discography"). */
const USUAL = new Set(['timeline', 'map', 'global map', 'overview', 'key figures', 'figures', 'actors', 'political', 'politics', 'humanitarian', 'casualties', 'human cost', 'human toll', 'economic', 'economy', 'contested', 'contested claims', 'claims', 'debates', 'military']);

/** The section a `navSections` id is about. */
export const navSection = (id: string): TopicSection | undefined => NAV_ID[id.replace(/^sec-/, '')];

export interface SectionName { label: string; /** The topic's own label exists in English only. */ lang?: 'en' }

/**
 * @param common what the topic's frame calls its blocks (page-frame.ts), where the usual name does not fit.
 * @param say the translation of a name only this topic uses ("Venues Map"), when the caller can look it up (local-text.ts).
 */
export function sectionName(section: TopicSection, nav: readonly NavSection[], locale: Locale, common: Partial<Record<TopicSection, string>> = {}, say?: Say['text']): SectionName {
  const own = nav.find((n) => navSection(n.id) === section)?.label;
  if (!own || USUAL.has(own.toLowerCase())) return { label: common[section] ?? NAMES[locale][section] };
  const label = navLabel(own, locale);
  if (locale === 'en' || label !== own) return { label };
  const said = say?.(own);
  return said && !said.lang ? { label: said.text } : { label, lang: 'en' };
}

/** HTML entities and tags some opening texts still carry. */
export const plain = (s: string): string => s
  .replace(/<[^>]+>/g, ' ')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&middot;/g, '\u00B7').replace(/&amp;/g, '&')
  .replace(/\s{2,}/g, ' ').trim();

/**
 * The first whole sentences of a text up to `max` characters, and what is left.
 * One sentence longer than that is cut at a word; a remainder too short to be
 * worth a click stays with the lead.
 */
export function splitLead(text: string, max: number): { lead: string; rest: string } {
  const all = plain(text);
  if (all.length <= max * 1.15) return { lead: all, rest: '' };
  const sentences = splitSentences(all).map((s) => s.trim()).filter(Boolean);
  let n = 0;
  let size = 0;
  while (n < sentences.length && size + sentences[n].length + 1 <= max) size += sentences[n++].length + 1;
  if (size < max * 0.25) {
    const cut = all.slice(0, max).replace(/\s+\S*$/, '').replace(/[,;:\s–—-]+$/, '');
    return { lead: `${cut}…`, rest: `…${all.slice(cut.length).replace(/^[,;:\s]+/, ' ')}` };
  }
  const rest = sentences.slice(n).join(' ');
  return rest.length < 60 ? { lead: all, rest: '' } : { lead: sentences.slice(0, n).join(' '), rest };
}

const words = (s: string): Set<string> => new Set(plain(s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 2));

/**
 * The event the opening headline tells, when it is one of the topic's newest: the same title, or nearly the same words.
 * `titleOf` is the title the page shows. An event served in English can still have its title translated in the list of
 * what is new; matched by its English title, the French page said the headline twice (30 Dec 2026).
 */
export function headlineEvent<E extends Pick<FlatEvent, 'id' | 'title' | 'resolvedDate'>>(headline: string, events: readonly E[], titleOf: (event: E) => string = (e) => e.title): E | undefined {
  const h = words(headline);
  if (h.size < 3) return undefined;
  let best: { event: E; share: number } | undefined;
  for (const event of [...events].sort((a, b) => b.resolvedDate.localeCompare(a.resolvedDate)).slice(0, 60)) {
    const w = words(titleOf(event));
    const shared = [...h].filter((x) => w.has(x)).length;
    const share = shared / Math.max(h.size, w.size, 1);
    if (share >= 0.7 && (!best || share > best.share)) best = { event, share };
  }
  return best?.event;
}

export interface LatestRow {
  id: string;
  day: string;
  title: string;
  lang?: string;
  /** The event's page. Absent where the page has no version in this language: the row opens in place. */
  href?: string;
  detail?: string;
  /** The text can wait for its translation when the title has it. */
  detailLang?: string;
  /** Who stands behind it, best tier first: "Reuters" or "Reuters +2". */
  publisher?: string;
  /** That one, when a government owns, runs or pays for it. */
  publisherState?: string;
  sources: Pick<Source, 'name' | 'url' | 'tier'>[];
  unverified: boolean;
  /** When its first source came out (published-at.ts). */
  published?: string;
}

function publisherOf(all: LatestRow['sources'], locale: Locale): Pick<LatestRow, 'publisher' | 'publisherState'> {
  // A name without a page adds nobody to the count beside a source that can be opened.
  const linked = all.filter((s) => s.url);
  const sources = linked.length ? linked : all;
  const byOrigin = new Map<string, { name: string; tier: number; source: LatestRow['sources'][number] }>();
  for (const s of sources) {
    const key = sourceOrigin(s) ?? s.name;
    const had = byOrigin.get(key);
    if (!had || s.tier < had.tier) byOrigin.set(key, { name: outletName(s.name), tier: s.tier, source: s });
  }
  const list = [...byOrigin.values()].sort((a, b) => a.tier - b.tier);
  if (!list.length) return {};
  const state = stateOutlet(list[0].source, locale);
  return { publisher: `${list[0].name}${list.length > 1 ? ` +${list.length - 1}` : ''}`, ...(state ? { publisherState: state } : {}) };
}

/**
 * What a topic's page opens with under its summary: what changed, or the
 * chapters of its story when it ended, or when none of what it has recorded
 * carries a day. Two topics with 78 and 107 events said "Nothing recorded yet"
 * because every one was dated "2026" (24 Dec 2026).
 */
export function openingBlock(o: { frame: string; chapters: number; dated: number; recorded: number }): 'contents' | 'latest' | undefined {
  if (o.chapters >= MIN_CHAPTERS && (o.frame === 'history' || !o.dated)) return 'contents';
  return o.dated || !o.recorded ? 'latest' : undefined;
}

const ownText = (text: string, edition: string | undefined, say?: Say['text']): Said => (edition ? { text: edition } : say?.(text) ?? { text, lang: 'en' });

/** An event's title as the page shows it: its own, or what the edition or the memory has of one still served in English. */
export function shownTitle(e: Pick<FlatEvent, 'id' | 'title'>, o: { locale: Locale; english?: ReadonlySet<string>; say?: Say['text']; told?: ReadonlyMap<string, { title?: string }> }): Said {
  return o.locale === 'en' || !o.english?.has(e.id) ? { text: e.title } : ownText(e.title, o.told?.get(e.id)?.title, o.say);
}

/** Days before the newest event a translated one may be and still open the page: older, it would pass for the news of today. */
export const OWN_OPENING_DAYS = 14;

/**
 * What opens the page when its headline waits for a translation: the newest
 * event the page can tell in its own language, with its day. 118 of 141 topics
 * opened in English on /pt/ (31 Dec 2026). `events`: newest first or not.
 */
export function ownOpening<E extends Pick<FlatEvent, 'id' | 'title' | 'detail' | 'resolvedDate'>>(events: readonly E[], o: { locale: Locale; english?: ReadonlySet<string>; say?: Say['text']; told?: ReadonlyMap<string, { title?: string; text?: string }> }): { event: E; title: string; text?: string } | undefined {
  const list = [...events].sort((a, b) => b.resolvedDate.localeCompare(a.resolvedDate));
  const since = list.length ? new Date(Date.parse(list[0].resolvedDate) - OWN_OPENING_DAYS * 86_400_000).toISOString().slice(0, 10) : '';
  for (const event of list) {
    if (event.resolvedDate < since) return undefined;
    const title = shownTitle(event, o);
    if (title.lang) continue;
    const text: Said = o.english?.has(event.id) ? ownText(event.detail, o.told?.get(event.id)?.text, o.say) : { text: event.detail };
    return { event, title: title.text, ...(text.lang || !text.text ? {} : { text: text.text }) };
  }
  return undefined;
}

/**
 * What changed: the newest events, without the one the headline above already
 * tells. Dates, not "3 hours ago": the page is built once and read for hours.
 */
export function latestRows(events: readonly FlatEvent[], o: { slug: string; locale: Locale; basePath: string; except?: string; english?: ReadonlySet<string>; spanish?: ReadonlySet<string>; say?: Say['text']; told?: ReadonlyMap<string, { title?: string; text?: string }>; /** The events of the list in every language (latest-events.ts `keptOf`). */ kept?: ReadonlySet<string> }): LatestRow[] {
  // An event is served in the page's language only whole. In a row, its title reads by itself: the day's
  // edition may have told it already, or the memory hold it while its text waits.
  const said = (e: FlatEvent): Pick<LatestRow, 'title' | 'lang' | 'detail' | 'detailLang'> => {
    if (o.locale === 'en' || !o.english?.has(e.id)) return { title: e.title, detail: e.detail };
    const told = o.told?.get(e.id);
    const title = shownTitle(e, o);
    const detail = ownText(e.detail, told?.text, o.say);
    return { title: title.text, ...(title.lang ? { lang: title.lang } : {}), detail: detail.text, ...(detail.lang ? { detailLang: detail.lang } : {}) };
  };
  /** The event's page in the page's language, where there is one. */
  const page = (e: FlatEvent): string | undefined =>
    o.locale === 'en' ? eventPermalink(o.slug, e.resolvedDate, e.id, o.basePath)
      : o.locale === 'es' && o.spanish?.has(e.id) ? eventPermalink(o.slug, e.resolvedDate, e.id, spanishBase(o.basePath)) : undefined;
  const newest = selectLatestEvents([...events], undefined, o.kept);
  const list = newest.length > 3 ? newest.filter((e) => e.id !== o.except) : newest;
  return list.map((e) => { const { detail, detailLang, ...title } = said(e); return ({
    id: e.id,
    day: e.resolvedDate,
    ...title,
    ...(page(e) ? { href: page(e) } : { detail, ...(detailLang ? { detailLang } : {}) }),
    ...publisherOf(e.sources, o.locale),
    sources: e.sources,
    unverified: e.status === 'unverified',
    ...(firstPublished(e.sources, e.resolvedDate) ? { published: firstPublished(e.sources, e.resolvedDate) } : {}),
  }); });
}

/** "21 Dec", and the year once it is not this one. */
export function rowDay(iso: string, locale: Locale, now: Date): string {
  return (iso.startsWith(`${now.getUTCFullYear()}-`) ? formatDayMonth(iso, locale) : dayLabel(iso, locale)) ?? iso;
}

export interface FigureView {
  id: string;
  label: string;
  value: string;
  /** How much room the value needs: a figure, a phrase or a sentence (KPI values go up to 80 characters). */
  size: 'l' | 'm' | 's';
  trend?: 'up' | 'down';
  labelLang?: string;
  /** Set where `value` or `change` is still in English on a localized page. */
  valueLang?: string;
  /** What the figure counts that its name does not say ("Includes missing people declared dead by law"). */
  caveat?: Said;
  /** What changed, in a line. */
  change?: string;
  changeLang?: string;
  /** The rest of a long change, and the note on it. */
  changeRest?: string;
  changeNote?: Said;
  date?: string;
  old: boolean;
  /** The day or month the figure is of, when its source line says one other than the day of the check. */
  dataDay?: string;
  source: Pick<KpiItem, 'source' | 'sourceUrl'>;
  /** The whole source line, when the figure shows only its start. */
  sourceFull?: string;
  /** A day count the site computes: no page says it. */
  computed: boolean;
  note?: Said;
}

interface Said { text: string; lang?: string }
/** How a text of the data reads on this page: local-text.ts, passed in because this module also runs in the browser. */
export interface Say { text: (text: string) => Said; value: (text: string) => Said }
const AS_WRITTEN: Say = { text: (text) => ({ text }), value: (text) => ({ text }) };

const CHANGE_LEAD = 110;

/** "Sep 8: UK, France, Canada sanction settlement goods": the news of a day, not how the figure moved. */
export const isNewsChange = (delta: string | undefined): boolean => /^(?:Jan|Feb|Mar|Apr|May|June?|July?|Aug|Sept?|Oct|Nov|Dec)[a-z]*\.? \d{1,2}(?:, \d{4})?:\s/.test(delta ?? '');

const CAVEAT_MAX = 90;
/** The first clause of a note that says what the figure includes: +3,112 dead in two months read as new deaths, and were the missing declared dead by law. */
export function caveatOf(note: string | undefined, said: Said): Said | undefined {
  if (!/^(?:Includes?|Including|Counts) /.test(note ?? '')) return undefined;
  const text = said.text.split(/[:.;](?=\s|$)/)[0].trim();
  return text && text.length <= CAVEAT_MAX ? { ...said, text } : undefined;
}

/** "US$220,000 M": the unit never falls alone on the next line. */
const withUnit = (value: string): string => value.replace(/(\d) (?=\S{1,3}$)/, '$1\u00a0');

export function figureViews(kpis: readonly KpiItem[], o: { now: Date; temporal: Temporal; locale: Locale; say?: Say }): FigureView[] {
  const say = o.say ?? AS_WRITTEN;
  return kpis.map((k) => {
    const { text: shown, lang: valueLang } = say.value(String(k.value));
    const value = withUnit(shown);
    const { text: label, lang: labelLang } = say.text(k.label);
    const d = k.deltaDetail;
    const period = d && d.value !== 0 ? say.value(d.period) : undefined;
    const news = isNewsChange(k.delta);
    const full: Said = k.delta && !news ? say.value(k.delta)
      : period ? { ...period, text: changeText({ value: k.value, deltaDetail: { ...d!, period: period.text } }, o.locale === 'es' ? 'es-MX' : o.locale) } : { text: '' };
    const { lead: change, rest: changeRest } = splitLead(full.text, CHANGE_LEAD);
    const changeLang = full.lang;
    const day = k.dayCounter ? null : dataDate(k.source, k.lastUpdated);
    const sourceFull = figureSource(k)?.full;
    const date = k.dayCounter ? undefined : dayLabel(k.lastUpdated, o.locale) ?? undefined;
    return {
      id: k.id,
      label,
      ...(labelLang ? { labelLang } : {}),
      value,
      size: value.length <= 11 ? 'l' : value.length <= 30 ? 'm' : 's',
      // An arrow with nothing beside it that says from what is a guess.
      ...((k.trend === 'up' || k.trend === 'down') && !(news && !full.text) ? { trend: k.trend } : {}),
      ...(valueLang ? { valueLang } : {}),
      ...(change ? { change } : {}),
      ...(changeLang ? { changeLang } : {}),
      ...(changeRest ? { changeRest } : {}),
      ...(change && k.deltaNote ? { changeNote: say.text(k.deltaNote) } : news ? { changeNote: say.value(k.delta!) } : {}),
      ...(date ? { date } : {}),
      old: isStaleKpi(k, o.now, o.temporal) && !!date,
      ...(day && day !== k.lastUpdated?.slice(0, 10) ? { dataDay: seriesDateLabel(day, o.locale) } : {}),
      source: { source: k.source, ...(k.sourceUrl ? { sourceUrl: k.sourceUrl } : {}) },
      ...(sourceFull ? { sourceFull } : {}),
      computed: !!k.dayCounter,
      ...(k.contested && k.contestNote && caveatOf(k.contestNote, say.text(k.contestNote)) ? { caveat: caveatOf(k.contestNote, say.text(k.contestNote)) } : {}),
      ...(k.contested && k.contestNote ? { note: say.text(k.contestNote) } : {}),
    };
  });
}

/** The blocks this topic has something to show in, in its frame's order. */
export function topicSections(has: Partial<Record<TopicSection, boolean>>, order: readonly TopicSection[] = TOPIC_SECTIONS): TopicSection[] {
  return order.filter((s) => has[s]);
}

/** Rows a long section shows before "Show N more". */
export const VISIBLE_ROWS = { latest: 5, storylines: 3, figures: 8, casualties: 5, economic: 6, claims: 4, political: 6, military: 5 } as const;
/** Characters of the opening summary before the rest folds. */
export const SUMMARY_LEAD = 520;
/** Words in a paragraph of that summary: about one idea. */
export const SUMMARY_PARAGRAPH = 32;
export const NOTE_LEAD = 220;

/** The first rows, and the rest: never a "show 1 more". */
export function fold<T>(rows: readonly T[], visible: number): { first: T[]; rest: T[] } {
  return rows.length <= visible + 1 ? { first: [...rows], rest: [] } : { first: rows.slice(0, visible), rest: rows.slice(visible) };
}

export interface RowGroup<T> { rows: T[]; /** The fold's button; the first rows have none. */ summary?: string }

const FOLDED_MAX = 60;
/** ": Gold, Bitcoin, Ether": what a fold hides, as many names as fit. Bitcoin was behind "Show 3 more" and nobody knew. */
export function folded(names: readonly string[]): string {
  const said: string[] = [];
  for (const n of names.map((x) => x.replace(/\s*\([^)]*\)/g, '').replace(/[,;:].*$/, '').trim())) {
    if (!n || [...said, n].join(', ').length > FOLDED_MAX) break;
    said.push(n);
  }
  return said.length ? `: ${said.join(', ')}${said.length < names.length ? '…' : ''}` : '';
}

/** The current rows (first ones, then "Show N more") and, folded on their own, the ones nobody has checked in months (figures.ts). */
export function rowGroups<T>({ current, earlier }: SplitFigures<T>, visible: number, w: { more: (n: number) => string; earlier: (n: number) => string }, nameOf?: (row: T) => string): RowGroup<T>[] {
  const { first, rest } = fold(current, visible);
  return [{ rows: first }, { rows: rest, summary: `${w.more(rest.length)}${nameOf ? folded(rest.map(nameOf)) : ''}` }, { rows: earlier, summary: w.earlier(earlier.length) }].filter((g) => g.rows.length > 0);
}
