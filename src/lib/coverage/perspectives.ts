/**
 * coverage/perspectives.ts — how a story's coverage splits: by the region an
 * outlet is based in, its ownership, whether it is local to the story's
 * country, its source tier, its language and (only where an open source
 * records one) its political lean. Pure.
 *
 * Every number shown is a count of outlets, never a percentage alone, and
 * unknowns are counted as their own group so a bar never claims more than
 * the registry knows.
 */
import type { CoverageItem } from './cluster';
import { LEANS, type Lean, type Ownership, type OutletRecord } from './outlets';

export type Locale = 'en' | 'es';

export const REGIONS = {
  'north-america': { en: 'North America', es: 'Norteamérica', countries: 'US CA' },
  'latin-america': { en: 'Latin America & Caribbean', es: 'América Latina y el Caribe', countries: 'MX GT BZ SV HN NI CR PA CU DO HT JM PR TT BS BB CO VE EC PE BO CL AR UY PY BR GY SR' },
  europe: { en: 'Europe', es: 'Europa', countries: 'GB IE FR DE ES PT IT NL BE LU CH AT DK NO SE FI IS PL CZ SK HU RO BG GR CY MT SI HR BA RS ME MK AL XK EE LV LT UA MD BY MC LI AD SM VA' },
  'russia-central-asia': { en: 'Russia & Central Asia', es: 'Rusia y Asia Central', countries: 'RU KZ UZ KG TJ TM AZ AM GE' },
  'middle-east-north-africa': { en: 'Middle East & North Africa', es: 'Oriente Medio y Norte de África', countries: 'TR IR IQ SY LB JO IL PS SA AE QA KW BH OM YE EG LY TN DZ MA' },
  'sub-saharan-africa': { en: 'Sub-Saharan Africa', es: 'África subsahariana', countries: 'NG GH KE ET SO SD SS ZA ZW ZM UG TZ RW BI CD CG CM SN ML BF NE TD CF GA GQ CI LR SL GN GW GM MR MZ MW AO NA BW LS SZ MG MU ER DJ BJ TG CV ST KM SC' },
  'south-asia': { en: 'South Asia', es: 'Asia del Sur', countries: 'IN PK BD LK NP BT MV AF' },
  'east-asia-pacific': { en: 'East Asia & Pacific', es: 'Asia Oriental y Pacífico', countries: 'CN JP KR KP TW HK MO MN SG MY ID PH TH VN KH LA MM BN TL AU NZ PG FJ' },
} as const;
export type RegionId = keyof typeof REGIONS;
const REGION_BY_COUNTRY = new Map<string, RegionId>();
for (const [id, r] of Object.entries(REGIONS) as [RegionId, (typeof REGIONS)[RegionId]][]) for (const c of r.countries.split(' ')) REGION_BY_COUNTRY.set(c, id);

export const regionOf = (country: string | null | undefined): RegionId | null => (country ? REGION_BY_COUNTRY.get(country.toUpperCase()) ?? null : null);

export const DIMENSIONS = ['region', 'ownership', 'locality', 'tier', 'language', 'lean'] as const;
export type Dimension = (typeof DIMENSIONS)[number];

export const UNKNOWN = 'unknown';

const OWNERSHIP_LABEL: Record<Ownership, Record<Locale, string>> = {
  state: { en: 'State-owned or state-run', es: 'Estatal o controlado por el Estado' },
  'state-funded': { en: 'Funded by a government', es: 'Financiado por un gobierno' },
  'public-broadcaster': { en: 'Public broadcaster', es: 'Medio público' },
  private: { en: 'Privately owned', es: 'Privado' },
  nonprofit: { en: 'Nonprofit', es: 'Sin fines de lucro' },
  unknown: { en: 'Ownership not recorded', es: 'Propiedad sin registrar' },
};
const LEAN_LABEL: Record<Lean, Record<Locale, string>> = {
  'far-left': { en: 'Far left', es: 'Extrema izquierda' },
  left: { en: 'Left', es: 'Izquierda' },
  'centre-left': { en: 'Centre-left', es: 'Centroizquierda' },
  centre: { en: 'Centre', es: 'Centro' },
  'centre-right': { en: 'Centre-right', es: 'Centroderecha' },
  right: { en: 'Right', es: 'Derecha' },
  'far-right': { en: 'Far right', es: 'Extrema derecha' },
};
const LANG_LABEL: Record<string, Record<Locale, string>> = {
  en: { en: 'English', es: 'Inglés' },
  es: { en: 'Spanish', es: 'Español' },
  pt: { en: 'Portuguese', es: 'Portugués' },
  fr: { en: 'French', es: 'Francés' },
  de: { en: 'German', es: 'Alemán' },
  ar: { en: 'Arabic', es: 'Árabe' },
  zh: { en: 'Chinese', es: 'Chino' },
  ru: { en: 'Russian', es: 'Ruso' },
  he: { en: 'Hebrew', es: 'Hebreo' },
};

export const DIMENSION_LABEL: Record<Dimension, Record<Locale, string>> = {
  region: { en: 'Where outlets are based', es: 'Dónde tienen sede los medios' },
  ownership: { en: 'Ownership', es: 'Propiedad' },
  locality: { en: 'Local or foreign', es: 'Local o extranjero' },
  tier: { en: 'Source tier', es: 'Nivel de fuente' },
  language: { en: 'Language', es: 'Idioma' },
  lean: { en: 'Political lean (as recorded by Wikidata)', es: 'Orientación política (según Wikidata)' },
};

/** A coverage item with what the registry knows about its outlet. */
export interface EnrichedItem extends CoverageItem {
  region: RegionId | null;
  ownership: Ownership;
  lean: OutletRecord['lean'];
}

export function enrich(items: CoverageItem[], lookup: (item: CoverageItem) => OutletRecord | null): EnrichedItem[] {
  return items.map((i) => {
    const o = lookup(i);
    const country = i.country ?? o?.country ?? null;
    return { ...i, country, lang: i.lang ?? o?.language ?? null, region: regionOf(country), ownership: o?.ownership ?? 'unknown', lean: o?.lean ?? null };
  });
}

/** The group an item falls in along one dimension (`unknown` when the registry does not say). */
export function groupOf(i: EnrichedItem, dim: Dimension, storyCountry: string | null): string {
  switch (dim) {
    case 'region': return i.region ?? UNKNOWN;
    case 'ownership': return i.ownership;
    case 'locality': return !i.country || !storyCountry || storyCountry === 'WW' ? UNKNOWN : i.country === storyCountry ? 'local' : 'foreign';
    case 'tier': return `tier-${i.tier}`;
    case 'language': return i.lang ?? UNKNOWN;
    case 'lean': return i.lean?.position ?? 'unrated';
  }
}

export function groupLabel(dim: Dimension, group: string, locale: Locale, storyCountry?: string | null): string {
  if (group === UNKNOWN) return locale === 'es' ? 'Sin dato' : 'Not recorded';
  switch (dim) {
    case 'region': return REGIONS[group as RegionId]?.[locale] ?? group;
    case 'ownership': return OWNERSHIP_LABEL[group as Ownership]?.[locale] ?? group;
    case 'locality': return group === 'local' ? (locale === 'es' ? `Con sede en ${storyCountry ?? 'el país'}` : `Based in ${storyCountry ?? 'the country'}`) : locale === 'es' ? 'Con sede fuera' : 'Based elsewhere';
    case 'tier': return `${locale === 'es' ? 'Nivel' : 'Tier'} ${group.replace('tier-', '')}`;
    case 'language': return LANG_LABEL[group]?.[locale] ?? group.toUpperCase();
    case 'lean': return group === 'unrated' ? (locale === 'es' ? 'Sin calificar' : 'Unrated') : LEAN_LABEL[group as Lean]?.[locale] ?? group;
  }
}

const ORDER: Record<Dimension, string[]> = {
  region: [...Object.keys(REGIONS), UNKNOWN],
  ownership: ['state', 'state-funded', 'public-broadcaster', 'private', 'nonprofit', 'unknown'],
  locality: ['local', 'foreign', UNKNOWN],
  tier: ['tier-1', 'tier-2', 'tier-3', 'tier-4'],
  language: ['en', 'es', 'pt', 'fr'],
  lean: [...LEANS, 'unrated'],
};

export interface BreakdownRow { group: string; count: number; outlets: string[] }

/** Outlet counts per group, in a fixed order (unknown last), empty groups dropped. */
export function breakdown(items: EnrichedItem[], dim: Dimension, storyCountry: string | null): BreakdownRow[] {
  const by = new Map<string, string[]>();
  for (const i of items) {
    const g = groupOf(i, dim, storyCountry);
    const l = by.get(g) ?? [];
    l.push(i.name);
    by.set(g, l);
  }
  const order = ORDER[dim];
  const rank = (g: string) => {
    const r = order.indexOf(g);
    if (g === UNKNOWN || g === 'unrated') return 1000;
    return r < 0 ? 500 : r;
  };
  return [...by.entries()].map(([group, outlets]) => ({ group, count: outlets.length, outlets: outlets.sort() })).sort((a, b) => rank(a.group) - rank(b.group) || b.count - a.count || a.group.localeCompare(b.group));
}

/** Minimum outlets with a referenced lean before a story shows a lean split. */
export const MIN_RATED_OUTLETS = 3;
/** Minimum outlets before a story gets a breakdown, framing or a gap flag. */
export const MIN_OUTLETS = 3;

export interface CoverageGap {
  dimension: 'region' | 'ownership';
  group: string;
  /** Outlets whose group is known (all in `group`). */
  known: number;
  total: number;
}

/**
 * A story covered from one side only: at least MIN_OUTLETS outlets, at least
 * two thirds of them with a known group, and every known one in the same
 * region, or every known one state-run (or every one a public broadcaster).
 * Region first.
 */
export function coverageGaps(items: EnrichedItem[], storyCountry: string | null): CoverageGap[] {
  if (items.length < MIN_OUTLETS) return [];
  const out: CoverageGap[] = [];
  for (const dim of ['region', 'ownership'] as const) {
    const groups = items.map((i) => groupOf(i, dim, storyCountry)).filter((g) => g !== UNKNOWN);
    if (groups.length < MIN_OUTLETS || groups.length * 3 < items.length * 2) continue;
    const distinct = new Set(groups);
    // Most outlets are privately owned, so "all private" says nothing; a story
    // carried only by state-run (or only public) outlets does.
    if (dim === 'ownership' && !['state', 'state-funded', 'public-broadcaster'].includes(groups[0])) continue;
    if (distinct.size === 1) out.push({ dimension: dim, group: groups[0], known: groups.length, total: items.length });
  }
  return out;
}

export function ratedCount(items: EnrichedItem[]): number {
  return items.filter((i) => i.lean).length;
}
