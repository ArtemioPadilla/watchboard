/**
 * The year recap made without a person: what the sessions may choose from,
 * and the rules that decide what reaches the screen (recap-cli.ts does the
 * I/O, year-recap.yml runs it).
 *
 * A session picks and writes; these rules check. What its first hand-made
 * edition taught (2026):
 *   - our own data miss things: the killing of El Mencho was in no event of
 *     ours, so the session also searches the web;
 *   - every month has its story, and two when they matter;
 *   - a figure is on screen only if the page it cites prints it;
 *   - the Spanish is written, not translated, and spells "Estados Unidos";
 *   - no count in the opening ("fourteen good things happened"): it is our pick.
 * Pure.
 */
import { z } from 'zod';
import type { FeatureCollection } from 'geojson';
import { saysFigure, sharedWords } from '../../../scripts/lib/figure-link.js';
import { plainWords } from '../../../scripts/lib/evidence-check.js';
import { classifySource, hostMatches, hostOf } from '../../../src/lib/source-tiers.js';
import type { TrackerEvent } from './data.js';
import { notProgress } from './good-news.js';
import { styleProblem, ungrounded } from './judge.js';
import { countryAt, featureByName, keepClear, storyCam } from './places.js';
import { REEL_MAX, recapNarration, recapTimeline, type RecapPlan, type RecapStory } from './recap.js';
import { bestTier, dayDiff, publisherCount, titleOverlap } from './select.js';
import { estimateSegment } from './timing.js';

export const EDITIONS = ['year', 'good'] as const;
export type RecapEdition = (typeof EDITIONS)[number];
export const LANGS = ['en', 'es'] as const;
type Lang = (typeof LANGS)[number];

// ── What the session chooses from ────────────────────────────────────────────

export interface Candidate {
  id: string;
  date: string;
  title: string;
  detail: string;
  /** Topics of ours that tell it, and outlets that reported it: how wide the news went. */
  topics: number;
  outlets: number;
  sources: { name: string; tier: number; url?: string }[];
  score: number;
}

export const PER_MONTH: Record<RecapEdition, number> = { year: 24, good: 26 };
/** One topic may not fill a month: a war has more events than the rest of the world together. */
export const PER_TOPIC = 4;

/** `happenings`: "tracker/event" → the id of the fact it tells (ontology/happenings). */
export function candidates(events: readonly TrackerEvent[], happenings: ReadonlyMap<string, string>, edition: RecapEdition, year: number, until: string): Candidate[] {
  const groups = new Map<string, TrackerEvent[]>();
  for (const e of events) {
    if (!e.date.startsWith(`${year}-`) || e.date > until || e.status === 'unverified') continue;
    if (bestTier(e) > (edition === 'good' ? 3 : 2)) continue;
    if (edition === 'good' && notProgress(e)) continue;
    const key = happenings.get(`${e.slug}/${e.id}`) ?? `${e.slug}/${e.id}`;
    groups.set(key, [...(groups.get(key) ?? []), e]);
  }
  const all = [...groups.entries()].map(([id, list]) => {
    const best = [...list].sort((a, b) => bestTier(a) - bestTier(b) || publisherCount(b) - publisherCount(a) || a.id.localeCompare(b.id))[0];
    const sources = [...new Map(list.flatMap((e) => e.sources).map((s) => [s.url ?? s.name, s])).values()].sort((a, b) => a.tier - b.tier);
    const topics = new Set(list.map((e) => e.slug)).size;
    const outlets = publisherCount({ sources });
    return {
      slug: best.slug,
      c: { id, date: best.date, title: best.title, detail: best.detail.slice(0, 150), topics, outlets, sources: sources.slice(0, 2), score: 4 * Math.min(4, topics - 1) + 3 * Math.min(5, outlets) + (sources[0]?.tier === 1 ? 4 : 0) },
    };
  }).sort((a, b) => b.c.score - a.c.score || a.c.date.localeCompare(b.c.date) || a.c.id.localeCompare(b.c.id));
  const count = new Map<string, number>();
  const bump = (k: string) => { count.set(k, (count.get(k) ?? 0) + 1); return count.get(k)!; };
  const kept: Candidate[] = [];
  for (const { slug, c } of all) {
    const month = c.date.slice(0, 7);
    if ((count.get(month) ?? 0) >= PER_MONTH[edition] || (count.get(`${month} ${slug}`) ?? 0) >= PER_TOPIC) continue;
    bump(month);
    bump(`${month} ${slug}`);
    kept.push(c);
  }
  return kept.sort((a, b) => a.date.localeCompare(b.date) || b.score - a.score);
}

/**
 * The dated lines of Wikipedia's page of the year, by month. They only tell
 * the session what to look for, and never a fact: it is how the killing of El
 * Mencho, in no event of ours, was found. Without references or wiki marks.
 */
export function yearPage(wikitext: string, until: string): { month: string; text: string }[] {
  const out: { month: string; text: string }[] = [];
  let month = 0;
  let day = '';
  const last = Number(until.slice(5, 7));
  const events = wikitext.split(/^== *Events *==$/m)[1]?.split(/^== *[^=]+==$/m)[0] ?? '';
  for (const line of events.split('\n')) {
    const head = line.match(/^=== *(\w+) *===/);
    if (head) { month = MONTH_NAMES.indexOf(head[1]) + 1; day = ''; continue; }
    if (!month || month > last || !line.startsWith('*')) continue;
    const text = line
      .replace(/<!--.*?-->/g, '')
      .replace(/<ref\b[^>]*\/>/g, '')
      .replace(/<ref\b[^>]*>.*?(?:<\/ref>|$)/g, '')
      .replace(/\{\{[^{}]*\}\}/g, '')
      .replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, '$1')
      .replace(/'{2,}|^\*+ */g, '')
      .replace(/\s+/g, ' ')
      .trim();
    // "* February 22" alone opens the list of that day's events.
    if (!line.startsWith('**')) day = text.match(/^\w+ \d{1,2}/)?.[0] ?? '';
    if (text.length < 30) continue;
    out.push({ month: `${until.slice(0, 4)}-${String(month).padStart(2, '0')}`, text: `${line.startsWith('**') ? `${day} – ` : ''}${text}`.slice(0, 190) });
  }
  return out;
}

// ── What the session writes ──────────────────────────────────────────────────

const TextSchema = z.object({ text: z.string(), highlight: z.string().optional(), value: z.string().optional(), label: z.string().optional(), place: z.string() });
export const PickSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]{2,40}$/),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  /** 1 is the one that matters most. */
  rank: z.number().int().min(1),
  en: TextSchema,
  es: TextSchema,
  lat: z.number().min(-90).max(90),
  lon: z.number().min(-180).max(180),
  /** As the map names it, or null at sea and for the whole world. */
  country: z.string().nullable(),
  aroundTheMoon: z.boolean().optional(),
  sources: z.array(z.object({ name: z.string().min(2), url: z.string().url() })).min(1).max(4),
  photos: z.array(z.string().min(3)).max(4).default([]),
});
export type RecapPick = z.infer<typeof PickSchema>;
export const PicksSchema = z.object({
  /** What stays open at the end of the year, or is worth watching in the next one. */
  open: z.object({ en: z.array(z.string().min(2).max(16)).min(3).max(5), es: z.array(z.string().min(2).max(16)).min(3).max(5) }),
  stories: z.array(z.unknown()).min(1),
});

export interface PageRead { url: string; ok: boolean; text: string; publishedAt?: string; why?: string }

/** Seventeen stories in 90 seconds are four seconds each: about sixty characters read aloud. */
export const LIMITS = { text: { en: 64, es: 70 }, value: 14, label: 76, place: 22 };
/** Fewer characters than this is a consent wall or an empty shell, not an article. */
export const MIN_PAGE = 600;

/** "First", "the worst", "a record": words the page has to say too. By family, in the languages our sources write in. */
const SUPERLATIVES: [RegExp, RegExp][] = [
  [/\bfirst\b(?! (?:\w+ )?(?:hours|day|week|month|half|round|quarter))|\bprimer[ao]?s?\b(?! (?:\w+ )?(?:horas|día|semana|mes|mitad|ronda|vuelta|ministr))/i, /\b(first|primer[ao]?|premi[eè]re?|primeir[ao]|maiden|inaugural|never before|ahead of|overtak\w+)\b/i],
  [/\b(record|historic|lowest|highest|best|worst|deadliest|hottest|all-time)\b|\b(récord|históric[ao]|mínimo|máximo|mejor|peor|más (?:bajo|alto|mortífer[ao]))\b/i, /\b(record|historic|lowest|highest|best|worst|deadliest|hottest|never|unprecedented|récord|históric[ao]|mínimo|máximo|mejor|peor|recorde|menor|maior|since (?:records|monitoring|measurements))\b/i],
  [/\b(largest|biggest|longest|fastest|most powerful)\b|\bmás (?:grande|larg[ao]|rápid[ao]|potente)\b/i, /\b(largest|biggest|longest|fastest|most powerful|más grande|mayor|plus grand|maior)\b/i],
];

export interface Verdict { pick: RecapPick; source: { name: string; url: string; tier: number }; /** No page that may be cited prints the figure: the story goes without it. Why, page by page. */ noFigure?: string }

/** On the 1:110m map small islands are missing and a border runs a few kilometres off: near is in. */
function inCountry(lon: number, lat: number, country: string, world: FeatureCollection): boolean {
  const near = [0, 0.3, -0.3].flatMap((x) => [0, 0.3, -0.3].map((y) => countryAt(lon + x, lat + y, world)));
  return near.includes(country) || near.every((c) => !c);
}

const UNITS_ES: [RegExp, string][] = [[/\bmillion\b/i, 'millones'], [/\bmonths\b/i, 'meses'], [/\byears\b/i, 'años'], [/\bdays\b/i, 'días'], [/\bhours\b/i, 'horas'], [/\bmiles\b/i, 'millas'], [/\bof\b/i, 'de']];

/** "13.2 months" and "16 of 20" count something the page may spell otherwise: then its number alone is looked for. */
const numberOf = (v: string) => (/million|billion|mill|mil |%/i.test(v) ? v : v.match(/[\d.,]+/)?.[0] ?? v);

/** "400 · people killed, at least, officials say" is no sentence on a card: the qualifier goes on the figure, "400+" or "~400". */
function tidyFigure(t: { value?: string | null; label?: string | null }): void {
  if (!t.value || !t.label || /[+~<>]/.test(t.value)) return;
  const m = t.label.match(/,?\s*\b(?:(at least|more than|over|al menos|por lo menos|como mínimo|más de)|(about|around|nearly|almost|cerca de|casi|alrededor de|aproximadamente))(?=,|$)/i);
  if (!m) return;
  t.label = t.label.replace(m[0], '').replace(/^,\s*/, '');
  t.value = m[1] ? t.value.replace(/\d[\d.,]*(?:\s?%)?/, '$&+') : `~${t.value}`;
}

/**
 * Who may be the source of a piece of good news besides the listed outlets,
 * official bodies and institutions of source-tiers.ts. That table gives tier 3
 * to any domain it does not know, and the first rehearsal (2027-01-02) put
 * "TIER 3 · INSTITUTIONAL — MapMyTimes" on screen for the WHO's own figure.
 * This list only says who may be cited; the tier still comes from the table.
 */
export const GOOD_NEWS_HOSTS: readonly string[] = [
  // Health
  'dana-farber.org', 'cartercenter.org', 'gavi.org', 'theglobalfund.org', 'polioeradication.org', 'dndi.org', 'path.org', 'cancer.org', 'cancerresearchuk.org', 'wellcome.org', 'statnews.com',
  // Animals and the planet
  'iucn.org', 'iucnredlist.org', 'cites.org', 'birdlife.org', 'worldwildlife.org', 'panda.org', 'wcs.org', 'nature.org', 'audubon.org', 'fauna-flora.org', 'darwinfoundation.org', 'galapagos.org', 'monarchwatch.org', 'wetlands.org', 'rewildingeurope.com', 'damremoval.eu', 'fundacion-biodiversidad.es', 'wri.org', 'globalforestwatch.org', 'oceana.org',
  // Energy and data
  'ember-energy.org', 'carbonbrief.org', 'ren21.net', 'ourworldindata.org', 'pv-magazine.com',
  // Science and its press
  'eso.org', 'rubinobservatory.org', 'home.cern', 'nationalgeographic.com', 'scientificamerican.com', 'newscientist.com', 'smithsonianmag.com', 'sciencenews.org', 'agenciasinc.es', 'phys.org', 'mongabay.com', 'insideclimatenews.org', 'downtoearth.org.in', 'agenciabrasil.ebc.com.br',
  // People
  'apminebanconvention.org', 'maginternational.org', 'halotrust.org', 'equalitynow.org', 'globalvoices.org',
];
/** Only a university can register these. */
const UNIVERSITY = /\.edu$|\.(?:edu|ac)\.[a-z]{2}$/;

/** Whether the good news may rest on this page: someone the table knows, or the list above. */
export function recognised(s: { name: string; url: string }): boolean {
  if (classifySource(s).kind !== 'unknown') return true;
  const host = hostOf(s.url);
  return !!host && (UNIVERSITY.test(host) || GOOD_NEWS_HOSTS.some((d) => hostMatches(host, d)));
}

const digits = (x: string) => (x.match(/\d+/g) ?? []).join('');

/** What the session wrote against the pages it cites: the story as it may be told, or why not. */
export function checkPick(raw: unknown, edition: RecapEdition, year: number, until: string, reads: ReadonlyMap<string, PageRead>, world: FeatureCollection): { ok: Verdict } | { problems: string[] } {
  const parsed = PickSchema.safeParse(raw);
  if (parsed.success) for (const lang of LANGS) parsed.data[lang].text = parsed.data[lang].text.trim().replace(/([^.?!…])$/, '$1.');
  if (parsed.success) for (const lang of LANGS) tidyFigure(parsed.data[lang]);
  // "The same figure in both languages" was obeyed to the letter: "89 million" in Spanish.
  if (parsed.success && parsed.data.es.value) parsed.data.es.value = UNITS_ES.reduce((v, [en, es]) => v.replace(en, es), parsed.data.es.value);
  // "645 millones de personas".
  if (parsed.success && /millones$/.test(parsed.data.es.value ?? '') && parsed.data.es.label && !/^de(?:l)? /.test(parsed.data.es.label)) parsed.data.es.label = `de ${parsed.data.es.label}`;
  // A trial's median is "mediana"; "supervivencia media" is another number.
  if (parsed.success && /\bmedian\b/i.test(parsed.data.en.label ?? '') && parsed.data.es.label) parsed.data.es.label = parsed.data.es.label.replace(/\bmedia\b/i, 'mediana');
  if (!parsed.success) return { problems: parsed.error.issues.slice(0, 4).map((i) => `${i.path.join('.')}: ${i.message}`) };
  const p = parsed.data;
  const problems: string[] = [];
  if (!p.date.startsWith(`${year}-`) || p.date > until || !Number.isFinite(Date.parse(p.date))) problems.push(`date ${p.date} is not a day of ${year} up to ${until}`);
  for (const lang of LANGS) {
    const t = p[lang];
    if (t.text.length < 20 || t.text.length > LIMITS.text[lang]) problems.push(`${lang}.text is ${t.text.length} characters (20–${LIMITS.text[lang]})`);
    if (t.highlight && !t.text.includes(t.highlight)) problems.push(`${lang}.highlight is not in the text, letter by letter`);
    if (!!t.value !== !!t.label) problems.push(`${lang}: a figure needs both value and label`);
    if (t.value && (t.value.length > LIMITS.value || !/\d/.test(t.value))) problems.push(`${lang}.value "${t.value}" is not a figure of at most ${LIMITS.value} characters`);
    if ((t.label ?? '').length > LIMITS.label) problems.push(`${lang}.label is ${t.label!.length} characters (≤ ${LIMITS.label})`);
    if (!t.place.trim() || t.place.length > LIMITS.place) problems.push(`${lang}.place "${t.place}" must have 1–${LIMITS.place} characters`);
    const style = styleProblem(`${t.text} ${t.label ?? ''}`);
    if (style) problems.push(`${lang}: ${style}`);
  }
  if (!!p.en.value !== !!p.es.value || digits(p.en.value ?? '') !== digits(p.es.value ?? '')) problems.push(`the figure is "${p.en.value}" in English and "${p.es.value}" in Spanish`);
  if (/\b(?:billion|thousand|trillion|percent)\b/i.test(p.es.value ?? '')) problems.push(`es.value "${p.es.value}" is in English`);
  if (/\bEE\.?\s?UU\b|\bEUA\b/.test(`${p.es.text} ${p.es.label}`)) problems.push('es: write "Estados Unidos", never "EE. UU."');
  if (plainWords(p.es.text) === plainWords(p.en.text)) problems.push('es.text is the English one');
  if (p.country && !featureByName(p.country, world)) problems.push(`country "${p.country}" is not a name of the map`);
  else if (p.country && !inCountry(p.lon, p.lat, p.country, world)) problems.push(`${p.lat}, ${p.lon} is not in ${p.country} (it is in ${countryAt(p.lon, p.lat, world) ?? 'no country'})`);

  // The first page, best tier first, that could be read, is about this and prints the figure.
  const ranked = p.sources.map((s) => ({ ...s, tier: classifySource(s).bestTier })).sort((a, b) => a.tier - b.tier);
  const allowed = ranked.filter((s) => (edition === 'good' ? s.tier <= 3 && recognised(s) : s.tier <= 2));
  if (!allowed.length) problems.push(`no source ${edition === 'good' ? 'that is an official body, a major outlet or one of the recognised institutions' : 'of tier 1–2'}: ${ranked.map((s) => `${s.name} ${s.tier}`).join(', ')}`);
  const why: string[] = [];
  let told: { s: (typeof ranked)[number]; figure: boolean } | undefined;
  for (const s of allowed) {
    const r = reads.get(s.url);
    if (!r?.ok || r.text.length < MIN_PAGE) { why.push(`${s.name}: could not be read (${r?.why ?? 'too little text'})`); continue; }
    const about = Math.max(...LANGS.map((l) => { const { hit, of } = sharedWords(`${p[l].text} ${p[l].place}`, r.text); return of ? hit / of : 0; }));
    if (about < 0.5) { why.push(`${s.name}: the page does not seem to be about this`); continue; }
    if (r.publishedAt && dayDiff(p.date, r.publishedAt.slice(0, 10)) < -2) { why.push(`${s.name}: published ${r.publishedAt.slice(0, 10)}, before it happened`); continue; }
    const loose = ungrounded(p.en.text, `${r.text} ${year}`);
    if (loose.length) { why.push(`${s.name}: does not say ${loose.join(', ')}`); continue; }
    const text = `${p.en.text} ${p.en.label ?? ''}`;
    const claim = SUPERLATIVES.find(([ours, theirs]) => ours.test(text) && !theirs.test(r.text));
    if (claim) { why.push(`${s.name}: does not say "${text.match(claim[0])![0]}"`); continue; }
    const figure = !!p.en.value && LANGS.some((l) => saysFigure(p[l].value!.replace(/[+~]/g, ''), r.text, p[l].label) || (numberOf(p[l].value!) !== p[l].value && saysFigure(numberOf(p[l].value!), r.text, p[l].label)));
    if (figure || !p.en.value) { told = { s, figure }; break; }
    why.push(`${s.name}: does not print ${p.en.value}`);
    told ??= { s, figure: false };
  }
  if (!told && allowed.length) problems.push(...why);
  if (problems.length || !told) return { problems };
  const { s } = told;
  return { ok: { pick: p, source: { name: s.name, url: s.url, tier: s.tier }, ...(p.en.value && !told.figure ? { noFigure: why.join('; ') } : {}) } };
}

// ── What goes in ─────────────────────────────────────────────────────────────

export const MAX_STORIES = 17;
/** The estimate runs some 4 % long in English; `trim` cuts what the recorded voice does not fit under Instagram's 90. */
export const TARGET_SECONDS = 88;

/** The best of each month, then the best of the rest while they fit; in the order they happened. */
export function choose(passed: readonly Verdict[], year: number, until: string, seconds: (v: readonly Verdict[]) => number): { chosen: Verdict[]; emptyMonths: string[] } {
  const ranked = [...passed].sort((a, b) => a.pick.rank - b.pick.rank || a.pick.date.localeCompare(b.pick.date));
  const chosen: Verdict[] = [];
  const other = (v: Verdict) => chosen.every((c) => c.pick.id !== v.pick.id && titleOverlap(c.pick.en.text, v.pick.en.text) < 0.6);
  const emptyMonths: string[] = [];
  for (let m = 1; m <= Number(until.slice(5, 7)); m++) {
    const month = `${year}-${String(m).padStart(2, '0')}`;
    const best = ranked.find((v) => v.pick.date.startsWith(month) && other(v));
    if (best) chosen.push(best);
    // The first days of a month still running have no news of the year yet.
    else if (!until.startsWith(month) || Number(until.slice(8)) > 20) emptyMonths.push(month);
  }
  for (const v of ranked) {
    if (!other(v)) continue;
    // In order of importance: a lesser story does not get in because it is shorter.
    if (chosen.length >= MAX_STORIES || seconds([...chosen, v]) > TARGET_SECONDS) break;
    chosen.push(v);
  }
  return { chosen: chosen.sort((a, b) => a.pick.date.localeCompare(b.pick.date)), emptyMonths };
}

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const listed = (x: string[], and: string) => `${x.slice(0, -1).join(', ')} ${and} ${x.at(-1)}`;
/** "Irán y Israel" is not Spanish. */
const y = (next: string) => (/^h?i(?!e)/i.test(next) ? 'e' : 'y');

/** The words around the stories: fixed, so that no session writes them. */
export function frame(edition: RecapEdition, lang: Lang, year: number, open: string[], asOf: string): Pick<RecapPlan, 'kicker' | 'hook' | 'outro' | 'aiLabel'> {
  const aiLabel = lang === 'es' ? 'Hecho con IA a partir de fuentes citadas · voz sintética' : 'AI-generated summary from cited sources · synthetic voice';
  const day = `${Number(asOf.slice(8))}`;
  if (edition === 'good') {
    return lang === 'es'
      ? { kicker: 'LAS BUENAS NOTICIAS', hook: { say: `De todo lo bueno que pasó en ${year}, estas son nuestras favoritas.`, highlight: 'nuestras favoritas.' }, outro: { say: 'Las buenas noticias también merecen seguimiento. Síguelas en watchboard.dev.', title: `PARA SEGUIR EN ${year + 1}`, open, foot: 'Cada historia muestra su fuente' }, aiLabel }
      : { kicker: 'THE GOOD NEWS', hook: { say: `Of all the good things that happened in ${year}, these are our favorites.`, highlight: 'our favorites.' }, outro: { say: 'Good news needs watching too. Follow it at watchboard.dev.', title: `TO WATCH IN ${year + 1}`, open, foot: 'The source of each story is on screen' }, aiLabel };
  }
  return lang === 'es'
    ? { hook: { say: `Las noticias que marcaron el ${year}, mes a mes.`, highlight: 'mes a mes.' }, outro: { say: `Siguen abiertos los conflictos en ${listed(open, y(open.at(-1)!))}. Las fuentes, en watchboard.dev.`, title: `CONFLICTOS ABIERTOS · ${day} DIC ${year}`, open, foot: 'Cada historia, con sus fuentes' }, aiLabel }
    : { hook: { say: `The news that shaped ${year}, month by month.`, highlight: 'month by month.' }, outro: { say: `Still open as the year ends: ${listed(open, 'and')}. The sources are at watchboard.dev.`, title: `STILL OPEN · DEC ${day}, ${year}`, open, foot: 'Every story, with its sources' }, aiLabel };
}

/** 0, 0 is how a session writes "the world": a point in the Gulf of Guinea. */
export const nowhere = (p: Pick<RecapPick, 'lat' | 'lon' | 'country'>): boolean => !p.country && Math.abs(p.lat) < 0.5 && Math.abs(p.lon) < 0.5;

export interface ChosenPhoto { src: string; credit: Record<Lang, string>; portrait?: boolean; at?: string }

export function buildPlan(edition: RecapEdition, lang: Lang, year: number, asOf: string, open: string[], chosen: readonly Verdict[], photos: ReadonlyMap<string, ChosenPhoto>, world: FeatureCollection): RecapPlan {
  let month = '';
  const stories = chosen.map(({ pick: p, source, noFigure }): RecapStory => {
    const t = p[lang];
    const feature = p.country ? featureByName(p.country, world) : null;
    const photo = photos.get(p.id);
    const name = MONTH_NAMES[Number(p.date.slice(5, 7)) - 1];
    // The English voice says the month when it changes; the Spanish one reads from the year bar.
    const lead = lang === 'en' && name !== month ? name : undefined;
    month = name;
    return {
      id: p.id,
      date: p.date,
      ...(lead ? { lead } : {}),
      text: t.text,
      ...(t.highlight ? { highlight: t.highlight } : {}),
      ...(t.value && t.label && !noFigure ? { figure: { value: t.value, label: t.label } } : {}),
      place: { name: t.place, lon: p.lon, lat: p.lat },
      ...(nowhere(p) ? { whole: true } : {}),
      focus: p.country ? [p.country] : [],
      // Without a country there is nothing to close in on: the sea, or the whole world.
      cam: p.country ? keepClear(storyCam({ lon: p.lon, lat: p.lat }, feature), [[p.lon, p.lat]], photo ? 695 : 825, 660, photo ? 760 : 1080) : { lon: p.lon, lat: Math.max(-40, Math.min(40, p.lat)), scale: 620 },
      tone: edition === 'good' ? 'good' : 'news',
      ...(p.aroundTheMoon ? { moon: true } : {}),
      ...(photo ? { photo: { src: photo.src, credit: photo.credit[lang], ...(photo.portrait ? { portrait: true } : {}), ...(photo.at ? { at: photo.at } : {}) } } : {}),
      source,
    };
  });
  return { format: 'recap', year, lang, edition, ...frame(edition, lang, year, open, asOf), stories, geo: [] };
}

export const estimatedSeconds = (plan: RecapPlan): number => recapTimeline(recapNarration(plan).map((x) => estimateSegment(x))).total;

/** The recorded voice ran past what Instagram takes: which story to leave out, or -1. Never the only one of its month. */
export function leaveOut(plan: RecapPlan, ranks: ReadonlyMap<string, number>): number {
  if (recapTimeline(plan.segments ?? []).total <= REEL_MAX - 1) return -1;
  const inMonth = (s: RecapStory) => plan.stories.filter((x) => x.date.slice(0, 7) === s.date.slice(0, 7)).length;
  const spare = plan.stories.map((s, i) => ({ i, s })).filter(({ s }) => inMonth(s) > 1 && !s.lead);
  return spare.sort((a, b) => (ranks.get(b.s.id) ?? 0) - (ranks.get(a.s.id) ?? 0))[0]?.i ?? -1;
}
