/**
 * ontology/entity-description.ts — who somebody is, in one line, in the
 * language of the page (plan 8.3).
 *
 * The line is Wikidata's own (`description`, `descriptionEs` in the catalog),
 * which anybody can edit: some judge ("narco-terrorist organization"), some
 * are broken. One that judges is not shown; the ones that matter here have a
 * plain line a person wrote, in REVIEWED. Without a line there is none: the
 * page says the kind and what is known from the topics, never an English line
 * on a Spanish page.
 */
export interface Described {
  id: string;
  description?: string;
  descriptionEs?: string;
}

/** Words that judge instead of saying what somebody is. */
const LOADED = /terroris|extremis|extrema (?:derecha|izquierda)|far-(?:right|left)|dictador|dictator|autocra|autorit|authoritarian|fundamentalis|jihadis|yihadis|islamis|radical|supremac|criminal sexual|sex offender|\bproxy\b|\bregime\b|régimen/i;

const REVIEWED: Record<string, { en: string; es: string }> = {
  Q18759744: { en: 'Israeli politician and lawyer (born 1980)', es: 'político y abogado israelí' },
  Q12403861: { en: "Israeli lawyer and politician, Minister of National Security (2022–2026)", es: 'abogado y político israelí, ministro de Seguridad Nacional (2022-2026)' },
  Q3462649: { en: 'Myanmar general and politician', es: 'general y político de Myanmar' },
  Q28858771: { en: 'Mexican drug lord (1966–2026)', es: 'narcotraficante mexicano (1966-2026)' },
  Q58132: { en: 'Venezuelan politician, president of Venezuela (2013–2026)', es: 'político venezolano, presidente de Venezuela (2013-2026)' },
  Q2904131: { en: 'American financier convicted of sex offences (1953–2019)', es: 'financiero estadounidense condenado por delitos sexuales (1953-2019)' },
  Q2457783: { en: 'Spanish politician (born 1961)', es: 'político español' },
  Q319153: { en: 'President of Somalia', es: 'presidente de Somalia' },
  Q7459020: { en: 'Iranian diplomat, Minister of Foreign Affairs (born 1962)', es: 'diplomático iraní, ministro de Relaciones Exteriores' },
  Q117907: { en: 'Palestinian armed group', es: 'grupo armado palestino' },
  Q309998: { en: 'Armed group in the Horn of Africa, affiliated with al-Qaeda', es: 'grupo armado del Cuerno de África, afiliado a Al Qaeda' },
  Q38799: { en: 'Palestinian political and military organization', es: 'organización política y militar palestina' },
  Q41053: { en: 'Lebanese political party and armed group, backed by Iran', es: 'partido político y grupo armado libanés, apoyado por Irán' },
  Q3042087: { en: 'Yemeni political and armed movement', es: 'movimiento político y armado de Yemen' },
  Q6126837: { en: 'Mexican criminal organization dedicated to drug trafficking', es: 'organización criminal mexicana dedicada al narcotráfico' },
  Q1586503: { en: 'Mexican criminal organization dedicated to drug trafficking', es: 'organización criminal mexicana dedicada al narcotráfico' },
  Q42418: { en: 'Afghan political and armed movement', es: 'movimiento político y armado de Afganistán' },
  Q212372: { en: 'Armed group in Nigeria', es: 'grupo armado de Nigeria' },
  Q2429253: { en: 'Armed group that began in Iraq and Syria', es: 'grupo armado surgido en Irak y Siria' },
  Q4119382: { en: 'Iraqi armed group', es: 'grupo armado iraquí' },
  Q205150: { en: 'French political party', es: 'partido político francés' },
  Q18210867: { en: 'Sudanese paramilitary group', es: 'grupo paramilitar sudanés' },
};

/** The line in `locale`, with a capital first letter; undefined when there is none worth showing. */
export function entityDescription(e: Described, locale: string): string | undefined {
  const lang = locale === 'es' ? 'es' : 'en';
  const reviewed = REVIEWED[e.id]?.[lang];
  const raw = (reviewed ?? (lang === 'es' ? e.descriptionEs : e.description))?.replace(/\s+/g, ' ').trim();
  if (!raw || (!reviewed && LOADED.test(raw))) return undefined;
  return raw.charAt(0).toUpperCase() + raw.slice(1);
}

/** Whether the line is Wikidata's, and not one of ours. */
export const fromWikidata = (e: Described): boolean => !(e.id in REVIEWED);
