/**
 * The translation rules handed to the model, for one target locale.
 *
 * These are the rules the per-file prompt of translate-data.yml carried (T-04
 * in docs/reviews/2026-12, audit accesibilidad-traducciones.md T6: variant per
 * locale, sentence case, whole datelines, number formats, glossary, names,
 * accuracy), minus everything about files: the model no longer sees ids,
 * values, dates or source objects, so "copy every other field byte for byte"
 * is now true by construction (scripts/translate/string-table.ts
 * `materialise`) instead of a request.
 *
 * The workflow passes the text as a step output (`rules`), so it lives here,
 * where tests/ci/translate-prompt.test.ts can read it, and is written once
 * for every agent session of the run.
 */

import { SPANISH_STYLE } from '../lib/house-style.js';

export type RulesLocale = 'es' | 'fr' | 'pt';

const VARIANT: Record<RulesLocale, string> = {
  es: `Mexican / neutral Latin American Spanish, never Castilian ("presiona", not "pulsa"; "computadora", not "ordenador"; "financiamiento", not "financiación").`,
  fr: `French as written in France, with French typography: a non-breaking space before « : ; ? ! », quotes as « … ».`,
  pt: `Brazilian Portuguese.`,
};

const VARIANT_LINE: Record<RulesLocale, string> = {
  es: '- es: Mexican / neutral Latin American Spanish',
  fr: '- fr: French as written in France',
  pt: '- pt: Brazilian Portuguese',
};

const FORMAT: Record<RulesLocale, string> = {
  es: '- es (Mexico): 1,234.5 · "28 mil millones de dólares" (not "$28 mil millones de USD") · "12 de abril de 2026"',
  fr: '- fr: 1 234,5 (non-breaking space) · "14 millions" (never the English word "million" after a number) · "3 130 milliards de dollars" · "12 avril 2026"',
  pt: '- pt (Brazil): 1.234,5 · "13,4 milhões" · "US$ 28 bi" · "12 de abril de 2026"',
};

const CASE_EXAMPLES: Record<RulesLocale, string> = {
  es: `  EN "Record Poverty Reduction Under AMLO's Social Programs"
  es "Reducción récord de la pobreza con los programas sociales de AMLO"  (not "Reducción Récord de Pobreza…")`,
  fr: `  EN "Record Poverty Reduction Under AMLO's Social Programs"
  fr "Réduction record de la pauvreté grâce aux programmes sociaux d'AMLO"  (not "Réduction Record de la Pauvreté…")`,
  pt: `  EN "Chernobyl: 40 Years After the Disaster"
  pt "Chernobyl: 40 anos após o desastre"  (not "40 Anos Após…")`,
};

const MONTHS: Record<RulesLocale, string> = {
  es: '"18 de mayo", "12 de abril de 2026"',
  fr: '"le 7 décembre", "12 avril 2026"',
  pt: '"18 de maio", "12 de abril de 2026"',
};

/** English | es | fr | pt */
const GLOSSARY: Array<[string, string, string, string]> = [
  [
    'forced disappearance / were forcibly disappeared',
    'desaparición forzada / fueron víctimas de desaparición forzada',
    'disparition forcée / ont été victimes de disparition forcée',
    'desaparecimento forçado / foram vítimas de desaparecimento forçado',
  ],
  ['ceasefire', 'cese al fuego', 'cessez-le-feu', 'cessar-fogo'],
  ['police officers (killed, wounded)', 'policías, agentes', 'policiers', 'policiais, agentes (not "oficiais", a military rank)'],
  ['Breaking: (title prefix)', 'Última hora:', 'Dernière minute :', 'Urgente:'],
  ['Day 45 / DAY 45', 'Día 45 / DÍA 45', 'Jour 45 / JOUR 45', 'Dia 45 / DIA 45'],
  ['Present (in "2016–Present")', 'presente', "aujourd'hui", 'presente'],
  ['casualties (military)', 'bajas', 'pertes', 'baixas'],
  ['an estimated N', 'unos N, alrededor de N (not "un estimado de N")', 'environ N', 'cerca de N'],
  ['impeachment / impeached (accused by parliament, not removed)', 'juicio político / sometido a juicio político (never "destituido")', 'procédure de destitution / mis en accusation (not "destitué")', 'processo de impeachment (not "destituído")'],
  ['year-end chart, year-end tour gross (Billboard)', 'lista anual, recaudación en la lista anual de giras (not "gira de fin de año")', 'classement annuel', 'lista anual'],
  ['curated', 'seleccionado (not "curado")', 'sélectionné', 'selecionado'],
  ['tracker (the product)', 'tema', 'sujet', 'tema'],
  ['Iran, Tehran, Moscow, Kenya, Romania, Poland, Vietnam, Yemen, Middle East, New Delhi', '', '', 'Irã, Teerã, Moscou, Quênia, Romênia, Polônia, Vietnã, Iêmen, Oriente Médio, Nova Délhi (never Irão, Moscovo, Quénia, Médio Oriente)'],
];

const COLUMN: Record<RulesLocale, 1 | 2 | 3> = { es: 1, fr: 2, pt: 3 };

export function isRulesLocale(locale: string): locale is RulesLocale {
  return locale === 'es' || locale === 'fr' || locale === 'pt';
}

/** The rules text for `locale`. Unknown locales get the rules without a variant section. */
export function translationRules(locale: string): string {
  const l = isRulesLocale(locale) ? locale : null;
  const glossary = l
    ? ['| English | ' + l + ' |', '|---|---|', ...GLOSSARY.filter((row) => row[COLUMN[l]]).map((row) => `| ${row[0]} | ${row[COLUMN[l]]} |`)].join('\n')
    : '';
  return `TRANSLATION RULES (target locale: ${locale})

INPUT: each chunk file is a JSON array of {"id", "f", "text"}. "text" is one
English string from the tracker data. "f" says where it is used — the file and
field, e.g. "meta.json heroHeadline", "kpis.json [].label", "digests.json
[].summary", "events [].detail", "claims.json [].sideA.text". Use it for tone
and length (a KPI label stays a short label), never translate it.
A long text comes in parts: ids "s12.1", "s12.2", … with "(part 1 of 3)" in
"f". Translate each part on its own, keeping its sentences in it; the parts
are joined back with a space.

OUTPUT: one JSON object mapping every id of the chunk to its translation, e.g.
{"s1": "…", "s2": "…"} — nothing else in the file (no array, no comments, no
Markdown fence). Every id of the chunk must be present exactly once; an id you
leave out stays untranslated and comes back in a later run.

HOW EACH ENTRY IS CHECKED (a rejected entry is dropped and retried later):
- empty, or not a string → rejected
- HTML tags (like <br>), URLs or {placeholders} added, removed or changed → rejected
- left in English: a sentence that still reads as English, or a text of three
  words or more identical to the English → rejected (lists of names are fine)
- much longer than the English (you added something) → rejected
Digits that differ from the English are reported for review.

LANGUAGE VARIANT:
${l ? `${VARIANT_LINE[l]} — ${VARIANT[l]}` : `- ${locale}: the standard written form of the language.`}
Every string must end up in the target language. An English sentence left in
place is rejected here and caught again on the published files
(scripts/check-translations.ts), so the reader sees English anyway.

CAPITALISATION — sentence case in es, fr and pt. The English headlines and KPI
labels are in Title Case; the translations are not: capital on the first word
and on proper nouns only.
${l ? CASE_EXAMPLES[l] : ''}
Month and weekday names are lowercase in all three: ${l ? MONTHS[l] : '"12 de abril de 2026"'}.

DATELINES ("meta.json dateline") — translate all of it:
"DAY 4214 — APRIL 2026 — INVESTIGATION STATUS" and "July 25, 2024–Present" are
text, not names. Translate the words and write dates the target-language way.

FORMAT — numbers and dates inside the text:
${l ? FORMAT[l] : ''}
Change the format, never the figure: every number, date and percentage must
say exactly what the English says.

NAMES:
${l === 'es' ? `- One form per person, group, place and acronym: the table under HOUSE STYLE. The rest
  as the Spanish-language press writes them; outlets stay as written (Reuters, Al Jazeera).` : `- People, places, organisations, outlets and acronyms stay as written
  (Reuters, AP, BBC, IAEA, UN, NATO, HRANA, IDF, IRGC, etc.). Do not translate
  source names, organisation names or acronyms.`}
- "meta.json operationName": copy it unchanged unless the operation or case has
  an established official name in the target language. Never half-translate
  one ("Opération Epic Fury / Lion rugissant" is wrong; "Operation Epic Fury"
  is right). A plain descriptive label such as "Full-Scale Invasion" is not a
  name: translate it.
- A text that is only names or a code ("UNAMA, OCHA, WHO") stays as it is.

${l === 'es' ? `${SPANISH_STYLE}

` : ''}GLOSSARY — use these renderings consistently:
${glossary}

ACCURACY — translate, do not edit: no sentence left out, nothing added that the
English does not say (an April 2026 pt digest dropped "an estimated 1,000–1,200
people jailed" and invented "um ponto de impasse nas negociações"). If a
sentence is hard, render it plainly rather than skip it.
`;
}
