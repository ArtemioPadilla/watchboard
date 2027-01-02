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
  Q1172005: { en: 'coast guard of China', es: 'guardia costera de China' },
  Q233838: { en: 'state of Myanmar', es: 'estado de Birmania' },
  Q867052: { en: 'region of Sudan', es: 'región de Sudán' },
  Q458417: { en: 'governorate of Lebanon', es: 'gobernación del Líbano' },
  Q7185007: { en: 'coast guard of the Philippines', es: 'guardia costera de Filipinas' },
  Q200127: { en: 'region of Ethiopia', es: 'región de Etiopía' },
  Q309489: { en: 'state of Sudan', es: 'estado de Sudán' },
  Q506578: { en: 'city in Somalia', es: 'ciudad de Somalia' },
  Q11690: { en: 'street in Manhattan, New York', es: 'calle de Manhattan, Nueva York' },
  Q170446: { en: 'region in the north of Ukraine', es: 'región del norte de Ucrania' },
  Q16552: { en: 'city in California, United States', es: 'ciudad de California, Estados Unidos' },
  Q3870: { en: 'capital of Kenya', es: 'capital de Kenia' },
  Q688306: { en: 'state of Sudan', es: 'estado de Sudán' },
  Q918501: { en: 'agency of the European Union', es: 'agencia de la Unión Europea' },
  Q1367437: { en: 'municipality in Sinaloa, Mexico', es: 'municipio de Sinaloa, México' },
  Q3624: { en: 'capital of Ethiopia', es: 'capital de Etiopía' },
  Q656: { en: 'city in Russia', es: 'ciudad de Rusia' },
  Q1522: { en: 'state of the United States', es: 'estado de Estados Unidos' },
  Q46475: { en: 'state of Mexico', es: 'estado de la República Mexicana' },
  Q46422: { en: 'state of Mexico', es: 'estado de la República Mexicana' },
  Q104994: { en: 'county in California, United States', es: 'condado de California, Estados Unidos' },
  Q170036: { en: 'region of Ukraine', es: 'región de Ucrania' },
  Q2107268: { en: 'President of Indonesia', es: 'presidente de Indonesia' },
  Q3159: { en: 'city in the south-west of Russia', es: 'ciudad del suroeste de Rusia' },
  Q172: { en: 'city in Canada, capital of Ontario', es: 'ciudad de Canadá, capital de Ontario' },
  Q899: { en: 'artificial waterway in Egypt', es: 'vía navegable artificial de Egipto' },
  Q1741: { en: 'capital of Austria', es: 'capital de Austria' },
  Q62: { en: 'city in California, United States', es: 'ciudad de California, Estados Unidos' },
  Q3079750: { en: 'Palestinian refugee camp in the Gaza Strip', es: 'campo de refugiados palestinos en la Franja de Gaza' },
  Q121157: { en: 'city in Iran, capital of Razavi Khorasan', es: 'ciudad de Irán, capital de Jorasán Razaví' },
  Q1249255: { en: 'province of Saudi Arabia', es: 'provincia de Arabia Saudita' },
  Q485566: { en: 'intelligence agency of South Korea', es: 'agencia de inteligencia de Corea del Sur' },
  Q3573: { en: 'region of Russia', es: 'región de Rusia' },
  Q1461799: { en: 'Russian oil company', es: 'petrolera rusa' },
  Q1574977: { en: 'United States government agency for trade', es: 'agencia de comercio del gobierno de Estados Unidos' },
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
