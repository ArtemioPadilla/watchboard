/**
 * figure-es.ts — a figure as the data writes it ("$145 billion", "~1,200
 * (est.)", "Up to 13 killed"), in Spanish, or nothing.
 *
 * Values and the counts of a table are not translated text: they change every
 * night, and a file is served in Spanish while its *text* is
 * (translation-fields.ts). Most of them are a number and one or two words from
 * a short list, so rules are enough, and they are free. One word outside the
 * list and the answer is undefined: half a phrase in Spanish is worse than the
 * phrase in English, which the page then marks as such (local-text.ts).
 *
 * Pure.
 */

const MONTHS: Record<string, string> = { jan: 'ene', feb: 'feb', mar: 'mar', apr: 'abr', may: 'may', jun: 'jun', jul: 'jul', aug: 'ago', sep: 'sep', oct: 'oct', nov: 'nov', dec: 'dic' };
const MONTH = '(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\\.?';
const monthEs = (m: string): string => MONTHS[m.slice(0, 3).toLowerCase()];

const NUMBER = '\\d[\\d,]*(?:\\.\\d+)?';
/** A figure or a range of them, with the sign of being one or the other kept. */
const RANGE = `(${NUMBER})(\\+?)(?:(\\s?[–-]\\s?)(\\$?)(${NUMBER})(\\+?))?`;

/** "2.3" thousand millions as Spanish counts them: 2,300. */
function thousands(n: string): string {
  const [int, dec = ''] = n.replace(/,/g, '').split('.');
  const shifted = `${int}${dec.padEnd(3, '0').slice(0, 3)}`.replace(/^0+(?=\d)/, '');
  const more = dec.slice(3);
  return `${shifted.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}${more ? `.${more}` : ''}`;
}

type Scale = 'million' | 'billion' | 'trillion';
const SCALE: Record<string, Scale> = { million: 'million', m: 'million', billion: 'billion', bn: 'billion', b: 'billion', trillion: 'trillion', tn: 'trillion', t: 'trillion' };

function scaled(text: string): string {
  const say = (currency: string, a: string, plusA: string, dash: string | undefined, b: string | undefined, plusB: string | undefined, word: string): string => {
    const scale = SCALE[word.toLowerCase()];
    const each = (n: string) => scale === 'billion' ? thousands(n) : n;
    const figure = `${currency ? 'US$' : ''}${each(a)}${plusA}${b ? `${dash!.trim()}${each(b)}${plusB ?? ''}` : ''}`;
    // Money and the short forms take the abbreviation; "21.9 million" is written out.
    if (scale === 'trillion') return `${figure} ${!b && a === '1' ? 'billón' : 'billones'}`;
    if (currency || word.length <= 2) return `${figure} M`;
    return `${figure} ${!b && a === '1' ? 'millón' : 'millones'}`;
  };
  return text
    .replace(new RegExp(`(\\$?)${RANGE}\\s?(million|billion|trillion)\\b(\\+?)`, 'gi'), (_, c, a, pa, d, _c2, b, pb, w, after) => say(c, a, pa || (b ? '' : after), d, b, pb || (b ? after : ''), w))
    .replace(new RegExp(`(\\$?)${RANGE}(bn|tn|[MBT])\\b(\\+?)`, 'g'), (_, c, a, pa, d, _c2, b, pb, w, after) => say(c, a, pa || (b ? '' : after), d, b, pb || (b ? after : ''), w))
    .replace(/(?<![A-Z$])\$(?=\d)/g, 'US$')
    // "$33.0 billion USD", "USD $37.9B": the currency once.
    .replace(/(US\$[^\s()]+(?: (?:M|billón|billones))?) USD\b/g, '$1')
    .replace(/\bUSD (?=~?US\$)/g, '');
}

/** Nouns and participles a count takes after it: [one, many]. */
const COUNTED: Record<string, [string, string]> = {
  killed: ['muerto', 'muertos'], dead: ['muerto', 'muertos'], deaths: ['muerte', 'muertes'], death: ['muerte', 'muertes'], fatalities: ['muerte', 'muertes'],
  injured: ['herido', 'heridos'], wounded: ['herido', 'heridos'], missing: ['desaparecido', 'desaparecidos'], detained: ['detenido', 'detenidos'], displaced: ['desplazado', 'desplazados'],
  arrested: ['detenido', 'detenidos'], evacuated: ['evacuado', 'evacuados'], hospitalized: ['hospitalizado', 'hospitalizados'], executed: ['ejecutado', 'ejecutados'], captured: ['capturado', 'capturados'],
  confirmed: ['confirmado', 'confirmados'], reported: ['reportado', 'reportados'], documented: ['documentado', 'documentados'], estimated: ['estimado', 'estimados'], verified: ['verificado', 'verificados'],
  civilian: ['civil', 'civiles'], civilians: ['civil', 'civiles'], soldier: ['soldado', 'soldados'], soldiers: ['soldado', 'soldados'], children: ['menor', 'menores'], people: ['persona', 'personas'],
  case: ['caso', 'casos'], cases: ['caso', 'casos'], country: ['país', 'países'], countries: ['país', 'países'], total: ['en total', 'en total'],
  year: ['año', 'años'], years: ['año', 'años'], month: ['mes', 'meses'], months: ['mes', 'meses'], week: ['semana', 'semanas'], weeks: ['semana', 'semanas'], day: ['día', 'días'], days: ['día', 'días'], hour: ['hora', 'horas'], hours: ['hora', 'horas'],
  points: ['punto', 'puntos'], seats: ['escaño', 'escaños'], votes: ['voto', 'votos'], million: ['millón', 'millones'],
};
const COUNTED_WORD = Object.keys(COUNTED).sort((a, b) => b.length - a.length).join('|');

/** Whole phrases, longest first. Case is the first letter's of the text. */
const PHRASES: [RegExp, string][] = ([
  ['tens of thousands', 'decenas de miles'], ['hundreds of thousands', 'cientos de miles'], ['tens of millions', 'decenas de millones'],
  ['hundreds', 'cientos'], ['thousands', 'miles'], ['dozens', 'decenas'], ['millions', 'millones'],
  ['not yet established', 'sin cifra todavía'], ['not reported', 'sin reporte'], ['none reported', 'ninguno reportado'], ['not applicable', 'no aplica'], ['n/a', 'sin dato'],
  ['unknown', 'se desconoce'], ['unconfirmed', 'sin confirmar'], ['undetermined', 'sin determinar'], ['contested', 'en disputa'], ['disputed', 'en disputa'], ['ongoing', 'en curso'], ['none', 'ninguno'], ['provisional', 'provisional'], ['preliminary', 'preliminar'],
  ['at least', 'al menos'], ['up to', 'hasta'], ['more than', 'más de'], ['fewer than', 'menos de'], ['less than', 'menos de'], ['over', 'más de'], ['nearly', 'casi'], ['almost', 'casi'], ['approximately', 'cerca de'], ['approx\\.?', 'cerca de'], ['about', 'cerca de'], ['around', 'cerca de'], ['roughly', 'cerca de'],
  ['est\\.', 'est.'], ['official estimate', 'estimación oficial'], ['official', 'cifra oficial'], ['estimates?', 'estimación'], ['estimated', 'est.'], ['both sides', 'ambos bandos'], ['all sides', 'todos los bandos'], ['cumulative', 'acumulado'], ['as reported', 'según lo reportado'],
  ['per year', 'al año'], ['a year', 'al año'], ['annually', 'al año'], ['per day', 'al día'], ['per month', 'al mes'], ['yoy', 'anual'], ['y/y', 'anual'], ['year[- ]over[- ]year', 'anual'], ['year[- ]on[- ]year', 'anual'], ['qoq', 'trimestral'], ['q/q', 'trimestral'], ['mom', 'mensual'], ['m/m', 'mensual'],
  ['down from', 'baja desde'], ['up from', 'sube desde'], ['unchanged', 'sin cambio'], ['no change', 'sin cambio'], ['projected', 'proyección'], ['forecast', 'pronóstico'], ['record high', 'récord'], ['full[- ]year', 'año completo'], ['percentage points', 'pp'], ['units offline', 'unidades fuera de servicio'], ['of gdp', 'del PIB'], ['gdp', 'del PIB'], ['per barrel', 'por barril'],
  ['and', 'y'], ['since', 'desde'], ['in', 'en'], ['to', 'a'], ['of', 'de'],
] as [string, string][]).map(([en, es]) => [new RegExp(`(?<![\\p{L}\\d])${en}(?![\\p{L}])`, 'giu'), es]);

/** Written the same in Spanish. */
const SAME = /^(?:US|M|pp|pts|pb|km|kg|m|cm|mm|kWh|MWh|GWh|TWh|kW|MW|GW|TW|GB|TB|ha|bpd|vs|est|ene|feb|mar|abr|may|jun|jul|ago|sep|oct|nov|dic|EUR|USD|MXN|RUB|TRY|ILS|[IVX]+)$/;

/** Marks a word already in Spanish, so the check at the end can tell it from one left in English. */
const OPEN = '\u0001';
const SHUT = '\u0002';
const done = (s: string): string => `${OPEN}${s}${SHUT}`;

/** What a change is measured against: "vs 2022 peak", "since 2019", "from Aug 2023 high". */
const AGAINST: Record<string, string> = {
  peak: 'al máximo', high: 'al máximo', low: 'al mínimo', trough: 'al mínimo', level: 'al nivel', levels: 'al nivel', baseline: 'a la base',
  average: 'al promedio', estimate: 'a la estimación', forecast: 'al pronóstico', record: 'al récord',
};
const BEFORE: Record<string, string> = { 'pre-war': 'de antes de la guerra', 'pre-crisis': 'de antes de la crisis', 'pre-coup': 'de antes del golpe', 'pre-pandemic': 'de antes de la pandemia', 'pre-covid': 'de antes del COVID', 'pre-disaster': 'de antes del desastre', 'pre-conflict': 'de antes del conflicto', 'pre-tariff': 'de antes de los aranceles' };
const POINT = `(?:(?:early|mid|late)[- ])?(?:Q[1-4] |H[12] )?(?:FY ?)?(?:${MONTH.replace('(', '(?:')} )?(?:\\d{1,2}, )?\\d{4}`;

const quarters = (s: string): string => s.replace(/\bQ([1-4])\b/g, (_, n) => `${['1.er', '2.º', '3.er', '4.º'][Number(n) - 1]} trim.`).replace(/\bH([12])\b/g, (_, n) => `${n === '1' ? '1.er' : '2.º'} sem.`);

/** Changes ("-12% from 2022 peak") before the word by word, which would read "desde 2022 máximo". */
function against(text: string): string {
  const day = (p: string): string => {
    let out = p.trim();
    const part = /^(early|mid|late)[- ]/i.exec(out);
    if (part) out = `${{ early: 'inicios', mid: 'mediados', late: 'fines' }[part[1].toLowerCase()]} de ${out.slice(part[0].length)}`;
    out = quarters(out).replace(/\bFY ?(?=\d{4})/i, 'el año fiscal ');
    out = out.replace(new RegExp(`${MONTH} (\\d{1,2}), (\\d{4})`), (_, m, d, y) => `${d} ${monthEs(m)} ${y}`);
    return out.replace(new RegExp(`${MONTH}(?= \\d{4})`), (_, m) => monthEs(m));
  };
  const joined = (s: string): string => s.replace(/\b(a|de) el\b/g, (_, p) => p === 'a' ? 'al' : 'del');
  const nouns = Object.keys(AGAINST).join('|');
  const eras = Object.keys(BEFORE).join('|');
  return text
    .replace(new RegExp(`\\b(vs\\.?|versus|from|since|compared (?:to|with)) (?:the |its )?(${POINT}) (${nouns})\\b`, 'gi'), (_, how, p, noun) => done(`${/^since$/i.test(how) ? 'desde' : 'frente'} ${AGAINST[noun.toLowerCase()].replace(/^al? /, (a: string) => /^since$/i.test(how) ? (a === 'al ' ? 'el ' : '') : a)} ${joined(`de ${day(p)}`)}`))
    .replace(new RegExp(`\\b(?:vs\\.?|versus|from|compared (?:to|with)) (?:the )?(${eras})(?: (levels?|baseline|average|peak|forecast))?\\b`, 'gi'), (_, era, noun) => done(`frente ${noun ? `${AGAINST[noun.toLowerCase()]} ` : 'al nivel '}${BEFORE[era.toLowerCase()]}`))
    .replace(new RegExp(`\\b(vs\\.?|versus|from|compared (?:to|with)) (${POINT})\\b`, 'gi'), (_, _how, p) => done(joined(`frente a ${day(p)}`)))
    .replace(new RegExp(`\\bsince (${POINT})\\b`, 'gi'), (_, p) => done(`desde ${day(p)}`));
}

export function figureEs(text: string): string | undefined {
  if (!/[A-Za-z$]/.test(text)) return text;
  let s = against(scaled(text).replace(/(\d)\s?(?:pts?|points)\b/g, '$1 pts'));
  s = s.replace(/\b(billón|billones|millón|millones)\b/g, (m) => done(m));
  s = s.replace(/\b[QH][1-4]\b/g, (m) => done(quarters(m))).replace(/\bFY ?(?=\d)/g, done('año fiscal '));
  // Dates: "Aug 25, 2026", "Aug 25", "Aug 2026", with their "as of".
  s = s.replace(/\bas of\b/gi, done('al'));
  s = s.replace(new RegExp(`\\b${MONTH}\\s(\\d{1,2}),\\s(\\d{4})`, 'g'), (_, m, d, y) => `${d} ${done(monthEs(m))} ${y}`);
  s = s.replace(new RegExp(`\\b${MONTH}\\s(\\d{1,2})(?!\\d)`, 'g'), (_, m, d) => `${d} ${done(monthEs(m))}`);
  s = s.replace(new RegExp(`\\b${MONTH}(?=\\s\\d{4}|[–-])`, 'g'), (_, m) => done(monthEs(m)));
  s = s.replace(new RegExp(`(${NUMBER})(\\+?)(\\s|-)(${COUNTED_WORD})(?![\\p{L}])`, 'giu'), (_, n: string, plus: string, _sep, w: string) => {
    const [one, many] = COUNTED[w.toLowerCase()];
    return `${n}${plus} ${done(n === '1' && !plus ? one : many)}`;
  });
  s = s.replace(/\/(yr|year)\b/gi, () => done(' al año')).replace(/\/day\b/gi, () => done(' al día')).replace(/\/(month|mo)\b/gi, () => done(' al mes')).replace(/\/(bbl|barrel)\b/gi, () => done(' por barril'));
  for (const [re, es] of PHRASES) s = s.replace(re, (m, at: number, whole: string) => {
    const before = whole.slice(0, at);
    if (before.lastIndexOf(OPEN) > before.lastIndexOf(SHUT)) return m;
    return done(/^[A-Z]/.test(m) && !/[\p{L}\d]/u.test(before) ? es[0].toUpperCase() + es.slice(1) : es);
  });
  const left = s.replace(new RegExp(`${OPEN}[^${SHUT}]*${SHUT}`, 'g'), ' ').match(/\p{L}[\p{L}'’]*/gu) ?? [];
  if (left.some((w) => !SAME.test(w))) return undefined;
  return s.replace(new RegExp(`[${OPEN}${SHUT}]`, 'g'), '')
    .replace(/\b(a|de|en) (?=(?:1\.er|2\.º|3\.er|4\.º) (?:trim|sem)\.|año fiscal)/g, (_, p) => ({ a: 'al ', de: 'del ', en: 'en el ' })[p as 'a'])
    .replace(/ {2,}/g, ' ').replace(/(\d)%/g, '$1 %').trim();
}
