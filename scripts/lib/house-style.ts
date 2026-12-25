/**
 * house-style.ts — Watchboard's style book (plan 6.3): one place for how the
 * site writes, in English and in Spanish.
 *
 * Two halves that must say the same:
 *   - ENGLISH_STYLE and SPANISH_STYLE, the text every session that writes for
 *     readers gets in its prompt (translations, nightly, act job, edition,
 *     opening texts, dates ahead);
 *   - houseSpanish() and houseHeadline(), which settle without a model what
 *     has one right answer. Every accepted Spanish text goes through the
 *     first; scripts/fix-event-lint.ts passes new titles through the second;
 *     scripts/translate/house-style.ts applies the first to what is published.
 *
 * A rule goes here only if it cannot be wrong for the text it matches. When
 * the answer depends on the English, the rule asks the English. Pure.
 */
import { splitSentences } from '../../src/lib/digest-text.js';

// ── Names ────────────────────────────────────────────────────────────────

export interface NameRule {
  /** The one form the site prints in Spanish. */
  es: string;
  /** Every other form, matched on word boundaries. */
  not: string[];
  /** What the English calls it, for the translators' table. */
  en: string;
  /** Words that follow (or precede) when the form is part of somebody else's name. */
  unlessAfter?: string;
  unlessBefore?: string;
  /** Only when the English says so: the letters mean something else elsewhere. */
  onlyIf?: RegExp;
}

/** One spelling per name. A person, group, place, outlet or acronym that shows up two ways gets a row. */
export const NAMES: NameRule[] = [
  { en: 'Volodymyr Zelensky', es: 'Volodímir Zelenski', not: ['Volod[iíy]m[iy]r Zelensk(?:i|y|yy|iy)'] },
  { en: 'Zelensky', es: 'Zelenski', not: ['Zelenskyy', 'Zelenskiy', 'Zelensky'] },
  { en: 'Khamenei', es: 'Jamenei', not: ['Khamenei', 'Jameneí'] },
  { en: 'Ben-Gvir', es: 'Ben-Gvir', not: ['Ben Gvir'] },
  { en: 'Hamas', es: 'Hamás', not: ['Hamas'] },
  { en: 'Hezbollah', es: 'Hezbolá', not: ['Hezbollah', 'Hizbollah', 'Hizbolá'] },
  { en: 'Al-Shabaab', es: 'Al Shabaab', not: ['[Aa]l-Shabaab', '[Aa]l-Shabab', 'Al Shabab', 'al Shabaab'] },
  { en: 'IDF', es: 'FDI', not: ['IDF'], unlessBefore: '[Ee]l|[Dd]el|al' },
  { en: 'UNIFIL', es: 'FINUL', not: ['UNIFIL', 'FPNUL'] },
  { en: 'RSF (Sudan)', es: 'RSF', not: ['FAR'], onlyIf: /\bRSF\b|Rapid Support/ },
  { en: 'PMF (Iraq)', es: 'FMP', not: ['PMF'], onlyIf: /\bPMF\b|Popular Mobili[sz]ation/ },
  { en: 'IAEA', es: 'OIEA', not: ['IAEA', 'AIEA'] },
  { en: 'NATO', es: 'OTAN', not: ['NATO'], unlessBefore: 'Pravda|[@#]' },
  { en: 'US', es: 'EE. UU.', not: ['EEUU', 'EE\\.UU\\.?'] },
  { en: 'Qatar', es: 'Catar', not: ['Qatar'], unlessAfter: 'Airways|Gas|Tribune|Energy|Investment|Charity|News|National|Foundation|Petroleum|Free', unlessBefore: 'Peninsula' },
  { en: 'Bahrain', es: 'Baréin', not: ['Bahréin', 'Bahrein'] },
  { en: 'Iraq', es: 'Irak', not: ['Iraq'], unlessAfter: 'Petroleum|Body|Oil|News|Business' },
  { en: 'Türkiye', es: 'Turquía', not: ['Türkiye'], unlessAfter: 'Today|Gazetesi' },
  { en: 'Kyiv', es: 'Kiev', not: ['Kyiv'], unlessAfter: 'Independent|Post|Star|School|International|Digital|Security|Pride' },
  { en: 'Khan Younis', es: 'Jan Yunis', not: ['Khan Youn[ie]s', 'Khan Yun[iu]s'] },
  { en: 'Jenin', es: 'Yenín', not: ['Jenin', 'Yenin'] },
  { en: 'Chernobyl', es: 'Chernóbil', not: ['Chernobyl', 'Chernobil'], unlessAfter: 'Children|Tour|Forum|NPP', unlessBefore: 'Report on|Inside' },
  { en: 'Sanaa', es: 'Saná', not: ["Sana['’]a", 'Sanaa'], unlessAfter: 'al-' },
  { en: 'Luhansk', es: 'Luhansk', not: ['Lugansk'] },
  { en: 'El Fasher', es: 'El Fasher', not: ['El-Fasher', 'Al-Fashir', 'Al Fashir'] },
  { en: 'Saudi Arabia', es: 'Arabia Saudita', not: ['Arabia Saudí'] },
  { en: 'Middle East', es: 'Medio Oriente', not: ['Oriente Medio'] },
  { en: 'Myanmar', es: 'Myanmar', not: ['Birmania'], onlyIf: /\bMyanmar\b/ },
];

/** People whose gender a translator cannot see in "Secretary Mullin". */
export const PEOPLE: { name: string; es: string; wrong: RegExp; right: string }[] = [
  { name: 'Markwayne Mullin', es: 'hombre: el secretario de Seguridad Nacional', wrong: /\b([Ll])a secretaria((?: de(?:l)? [^,.;:]{2,40})?,? (?:Markwayne )?Mullin)\b/g, right: 'secretario' },
];

// ── The book ─────────────────────────────────────────────────────────────

/** Said the English way → how it is said. The third column is for the prompt only when there is no pattern. */
const CALQUES: { en: string; es: string; from?: RegExp; to?: string | ((...m: string[]) => string); onlyIf?: RegExp }[] = [
  { en: 'policy rate', es: 'tasa de referencia (no "tasa de política")', from: /\btasa de política\b(?! monetaria)/g, to: 'tasa de referencia' },
  { en: 'over the past day (into the morning of the 23rd)', es: 'en las últimas 24 horas; "entre el día anterior y la mañana del 23" (no "durante el último día y hasta…")', from: /\bdurante el último día y hasta la mañana\b/g, to: 'entre el día anterior y la mañana' },
  { en: 'in the past day', es: 'en las últimas 24 horas (no "en el último día")', from: /\b(en|durante) el último día\b(?! (?:de|del|antes|y)\b)/g, to: '$1 las últimas 24 horas', onlyIf: /\b(?:past|last|previous) (?:day|24 hours)\b/i },
  { en: 'SpaceX lands the booster', es: 'SpaceX hace aterrizar el propulsor ("aterrizar" no lleva objeto)', from: /\baterriz(aron|an|a|ó) (?=(?:el|los|su|sus|la|las|otro|un) (?:propulsor|cohete|etapa|primera etapa))/g, to: (_, end) => `${{ a: 'hace', ó: 'hizo', an: 'hacen', aron: 'hicieron' }[end]} aterrizar ` },
  { en: 'operative (of a group)', es: 'integrante (no "operativo")', from: /\b(operativos?) (?!del? \d)(?=(?:[a-záéíóúñ]+ )?(?:de(?:l)? |(?:Nukhba|Hezbolá|Hamás)\b))/g, to: (_, w) => `integrante${w.endsWith('s') ? 's' : ''} `, onlyIf: /\boperatives?\b/i },
  { en: 'gene editing', es: 'edición genética (no "génica")', from: /\bedición génica\b/g, to: 'edición genética' },
  { en: 'ceasefire', es: 'cese al fuego (no "alto el fuego")', from: /\balto (?:el|al) fuego\b/g, to: 'cese al fuego' },
  { en: 'flagship (project, initiative)', es: 'proyectos emblemáticos (no "buques insignia")', from: /\bbuques insignia\b/g, to: 'proyectos emblemáticos', onlyIf: /\bflagships?\b(?!.*\b(?:navy|fleet|ship|vessel)\b)/i },
  { en: 'about 4 times all of 2025', es: 'unas cuatro veces la cifra de todo 2025', from: /\bveces todo (?=20\d\d\b)/g, to: 'veces la cifra de todo ' },
  { en: 'cardinals will be created', es: 'el papa creará cardenales (voz activa)' },
  { en: 'is due to / set to / scheduled to', es: 'futuro o "está previsto que" ("subirán a 50%"); "debe" solo cuando hay obligación' },
];

const table = (rows: string[][]): string => rows.map((r) => `| ${r.join(' | ')} |`).join('\n');

/** For sessions that write Spanish, translated or not. */
export const SPANISH_STYLE = `HOUSE STYLE FOR SPANISH (Mexican/neutral; a program applies the mechanical part afterwards)
- Headline: one fact, sentence case, no full stop at the end. Two facts that must share a line go with a semicolon; "mientras" only when one happens during the other.
- What is scheduled goes in the future or with "está previsto que": "Los aranceles subirán a 50%". "Debe" means an obligation, never a date.
- "y" stays before hie-: "matan a dos y hieren a tres" (but "e hizo", "e Irán").
- Dates inside a sentence are written whole: "el 18 de diciembre". Only labels and lists shorten, without a full stop, and September is "sep": "18 dic", "sep 2026". Never "2026-04-26".
- Quotation marks “ ”; ‘ ’ only inside other quotation marks. No « », " or ' .
- 50%, without a space. EE. UU., with it.
- The product's word for "tracker" is "tema"; a "tier" is a "nivel".
- No article before a name that has one: "según Los Angeles Times", "mientras El Niño". "La primera alza", not "el primer alza".
- An acronym readers do not know goes after its name the first time; if the name is common in Spanish, use the name: "la Guardia Revolucionaria", not "la IRGC".

One form per name:
${table([['English', 'Spanish'], ['---', '---'], ['IRGC', 'la Guardia Revolucionaria'], ...NAMES.filter((n, i) => i !== 0).map((n) => [n.en, n.es]), ...PEOPLE.map((p) => [p.name, p.es])])}

Not a word-for-word copy:
${table([['English', 'Spanish'], ['---', '---'], ...CALQUES.map((c) => [c.en, c.es])])}`;

/** Longest headline a writer should aim for; longer ones stay but nobody writes one on purpose. */
export const HEADLINE_AIM = 100;

/** For sessions that write English events, headlines and summaries. */
export const ENGLISH_STYLE = `HOUSE STYLE — titles, heroHeadline and text:
- One title, one fact, at most ${HEADLINE_AIM} characters, sentence case ("Nigeria shuts border crossings"), no full stop. Never join two
  stories with "as" or "while": those words are for things that happen together or because of each other. The second story
  has its own event; the headline takes the bigger one.
- Say who did it. A president who announces a strike did not kill anybody: "Colombian bombing kills rebel leader, president says".
- No ", Al Jazeera reports" at the end: the source is printed under the title. Name the outlet only when the claim is its own
  finding or rests on its unnamed sources ("US plans to pull troops, BBC reports").
- The text adds what the title does not say. Do not repeat the title as its first sentence.
- US spelling (defense, center, organization) except in proper names. Zelensky, Hezbollah, Khan Younis. Dates as "Dec 24, 2026".
- Mexican legal terms: "vinculado a proceso" = ordered to stand trial (never "linked to trial"); "juez de control" = pretrial
  judge; "en flagrancia" = caught in the act; "desafuero" = vote to strip his immunity; "amparo" = amparo, a
  constitutional injunction; "prisión preventiva" = pretrial detention.`;

// ── Spanish: what has one answer ─────────────────────────────────────────

const L = '\\p{L}\\p{N}';
const word = (alts: string): string => `(?<![${L}])(?:${alts})(?![${L}])`;

const nameRules = NAMES.map((n) => ({
  re: new RegExp(`${n.unlessBefore ? `(?<!(?:${n.unlessBefore}) ?)` : ''}(?<![/@#.\\-])${word(n.not.join('|'))}(?!\\.(?:com|org|net|gov))${n.unlessAfter ? `(?! (?:${n.unlessAfter})\\b)` : ''}`, 'gu'),
  es: n.es,
  onlyIf: n.onlyIf,
}));

const MONTH: Record<string, string> = {
  ene: 'enero', feb: 'febrero', mar: 'marzo', abr: 'abril', may: 'mayo', jun: 'junio', jul: 'julio', ago: 'agosto', sep: 'septiembre', sept: 'septiembre', oct: 'octubre', nov: 'noviembre', dic: 'diciembre',
};
const MONTHS = Object.values(MONTH).filter((m, i, a) => a.indexOf(m) === i);
const M = '(ene|feb|mar|abr|may|jun|jul|ago|sept?|oct|nov|dic)';
/** A full stop after an abbreviated month ends the sentence only when a new one starts, or the text ends. */
const endsSentence = (after: string): boolean => /^\.(?:\s+(?:["“«¿¡(]*\p{Lu})|\s*$)/u.test(after);
/** "El 20 de dic. Israel atacó": the date opens the sentence, so the stop is only the abbreviation's. */
const opensSentence = (before: string): boolean => /(?:^|[.;:!?]\s+)(?:[Ee]l|[Dd]el|[Dd]esde el|[Hh]asta el|[Aa] partir del|[Pp]ara el)?\s*\d{1,2}(?: ?(?:-|–|y|al) ?\d{1,2})? (?:de )?$/.test(before);

function dates(text: string): string {
  // Longer than a label: a sentence, where a date is written whole.
  const prose = text.length > 80 || /[.!?]$/.test(text);
  const stop = (s: string, end: number, start: number): string => (endsSentence(s.slice(end)) && !opensSentence(s.slice(0, start)) ? '.' : '');
  const swap = (s: string, re: RegExp, out: (m: RegExpExecArray) => string | null): string => {
    let last = 0;
    let res = '';
    for (const m of s.matchAll(re)) {
      const start = m.index;
      const end = start + m[0].length;
      const next = out(m as RegExpExecArray);
      if (next === null) continue;
      const dotted = s[end] === '.';
      res += s.slice(last, start) + next + (dotted ? stop(s, end, start) : '');
      last = end + (dotted ? 1 : 0);
    }
    return res + s.slice(last);
  };
  const edge = `(?![${L}])`;
  // "18 de dic.", "9-10 de sept. de 2026"
  let t = swap(text, new RegExp(`(?<=\\d(?:\\.?º)? de )${M}${edge}`, 'gu'), (m) => MONTH[m[1]]);
  // "el 18 dic" inside a sentence; "(18 dic)" stays short.
  if (prose) {
    t = swap(t, new RegExp(`(?<=(?:^|[^${L}])(?:[Ee]l|[Dd]el|al) (?:\\d{1,2}(?:-| y | al )?)?\\d{1,2} )${M}${edge}`, 'gu'), (m) => `de ${MONTH[m[1]]}`);
    t = t.replace(new RegExp(`(?<=\\d de (?:${MONTHS.join('|')})) (?=20\\d\\d(?!\\d))`, 'g'), ' de ');
  }
  // "oct. de 2025": whole, unless it closes or opens a range ("feb–jun de 2026").
  t = swap(t, new RegExp(`(?<![${L}–-])${M}(?=\\.? de (?:19|20)\\d\\d(?![\\d–-]))`, 'gu'), (m) => MONTH[m[1]]);
  // What stays short has no stop, and one form of September. "mar" alone is the sea.
  t = t.replace(/(?<![\p{L}])sept(?=\.?(?![\p{L}]))/gu, 'sep');
  t = t.replace(/(?<![\p{L}\p{N}])(ene|feb|abr|may|jun|jul|ago|sep|oct|nov|dic)\.(?=(?:[),;:–/-]| (?:de |[\p{Ll}\d(–—→/+-])))/gu, '$1');
  t = t.replace(/(?<=\d )mar\.(?=(?:[),;:–/-]| (?:de |[\p{Ll}\d(–—→/+-])))/gu, 'mar');
  t = t.replace(/(?<![\p{L}\p{N}])mar\.(?=[–-])/gu, 'mar');
  // "el 2026-08-13", "desde 2026-04-26"
  t = t.replace(/\b([Ee]l|[Dd]el|al|[Dd]esde|[Hh]asta) (20\d\d)-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])\b/g, (_, p: string, y: string, mo: string, d: string) =>
    `${p}${/^(?:desde|hasta)$/i.test(p) ? ' el' : ''} ${Number(d)} de ${MONTHS[Number(mo) - 1]} de ${y}`);
  return t;
}

/**
 * “ ” for every quotation, ‘ ’ for one inside another. An apostrophe inside
 * a name (Be'eri, Ad-Da'wa) or one that opens it (Abu 'Elba) is not a mark:
 * a single quote counts only when it has its pair. A text whose marks do not
 * pair is left as it was.
 */
export function houseQuotes(text: string): string {
  if (!/["'«»]/.test(text) || /<[a-z]+ [^>]*=/i.test(text)) return text;
  const chars = [...text];
  const isWord = (c: string | undefined): boolean => c !== undefined && /[\p{L}\p{N}]/u.test(c);
  const isSpace = (c: string | undefined): boolean => c === undefined || /\s/.test(c);
  type Mark = { at: number; kind: 'd' | 's'; open: boolean; pair?: Mark };
  const marks: Mark[] = [];
  chars.forEach((c, at) => {
    const [prev, next] = [chars[at - 1], chars[at + 1]];
    if (c === '«' || c === '“') marks.push({ at, kind: 'd', open: true });
    else if (c === '»' || c === '”') marks.push({ at, kind: 'd', open: false });
    else if (c === '"') marks.push({ at, kind: 'd', open: !isWord(prev) && !isSpace(next) && !/[.,;:!?…)%]/.test(prev ?? ' ') && !/[.,;:)]/.test(next ?? ' ') });
    else if (c === "'" && !(isWord(prev) && isWord(next))) {
      if (!isWord(prev) && !isSpace(next) && !/[.,;:!?…)%]/.test(prev ?? ' ')) marks.push({ at, kind: 's', open: true });
      else if (!isSpace(prev)) marks.push({ at, kind: 's', open: false });
    }
  });
  // Doubles first: they are never apostrophes, so one without its pair says the text is broken.
  const pairUp = (kind: 'd' | 's'): boolean => {
    let whole = true;
    let open: Mark[] = [];
    for (const m of marks.filter((x) => x.kind === kind)) {
      if (m.open) {
        // A single quote that opens while another is open: the earlier one was an apostrophe.
        if (kind === 's') open = [];
        open.push(m);
      } else {
        const o = open.pop();
        if (o) { o.pair = m; m.pair = o; } else whole = false;
      }
    }
    return whole && open.length === 0;
  };
  if (!pairUp('d')) return text;
  pairUp('s');
  const paired = marks.filter((m) => m.pair);
  // A single pair that straddles a double one is not a quotation.
  const doubles = paired.filter((m) => m.kind === 'd' && m.open);
  const straddles = (m: Mark): boolean => {
    const [a, b] = m.open ? [m.at, m.pair!.at] : [m.pair!.at, m.at];
    return doubles.some((d) => (d.at < a && a < d.pair!.at) !== (d.at < b && b < d.pair!.at));
  };
  const real = paired.filter((m) => m.kind === 'd' || !straddles(m));
  let depth = 0;
  for (const m of real.sort((x, y) => x.at - y.at)) {
    if (!m.open) depth--;
    chars[m.at] = depth % 2 === 0 ? (m.open ? '“' : '”') : (m.open ? '‘' : '’');
    if (m.open) depth++;
  }
  return chars.join('');
}

const OBLIGED = /\b(?:must|should|ha(?:s|ve|d) to|needs? to|ought|requir\w*|obliged|deadline|demands?|orders?|ordered|calls? on|urges?)\b/i;
const SCHEDULED = /\b(?:due|set|scheduled|expected|slated|planned) (?:to|for|in|on|as|at|by)\b|\bto (?:begin|start|take|rise|go|become)\b|\b(?:begins?|starts?|rises?|takes?) /i;
const FUTURE: Record<string, string> = { tener: 'tendr', poner: 'pondr', venir: 'vendr', salir: 'saldr', hacer: 'har', decir: 'dir', poder: 'podr', querer: 'querr', saber: 'sabr', haber: 'habr', caber: 'cabr', valer: 'valdr' };
const FUTURE_TAIL = new RegExp(`(?:${Object.keys(FUTURE).join('|')})$`);
const future = (inf: string, plural: boolean): string => {
  const stem = FUTURE_TAIL.test(inf) ? inf.replace(FUTURE_TAIL, (v) => FUTURE[v]) : inf.replace('í', 'i');
  return stem + (plural ? 'án' : 'á');
};
/** "deben subir a 50%" → "subirán a 50%", when the English says it is due and nobody is obliged. */
function scheduled(text: string, english: string): string {
  if (OBLIGED.test(english) || !SCHEDULED.test(english)) return text;
  return text.replace(/(?<![\p{L}])(D|d)ebe(n?) ([a-záéíóúñ]+[aeií]r)(se)?(?![\p{L}])/gu, (_, d: string, n: string, inf: string, se: string | undefined) => {
    const verb = future(inf, n === 'n');
    const out = se ? `se ${verb}` : verb;
    return d === 'D' ? out.charAt(0).toUpperCase() + out.slice(1) : out;
  });
}

function irgc(text: string): string {
  return text
    .replace(/\((?:el |la )?(?:IRGC|CGRI)\)(?=\.|,|;|:|\)| |$)/g, '\u0000').replace(/ ?\u0000/g, '')
    .replace(/(?<![\p{L}])[Dd]el (?:IRGC|CGRI)\b/gu, 'de la Guardia Revolucionaria')
    .replace(/(?<![\p{L}])al (?:IRGC|CGRI)\b/gu, 'a la Guardia Revolucionaria')
    .replace(/(?<![\p{L}])El (?:IRGC|CGRI)\b/gu, 'La Guardia Revolucionaria')
    .replace(/(?<![\p{L}])el (?:IRGC|CGRI)\b/gu, 'la Guardia Revolucionaria')
    .replace(/(?<![\p{L}@#/.])(?:IRGC|CGRI)\b(?!\.)/gu, 'Guardia Revolucionaria');
}

/** Abbreviations whose stop is theirs, not the sentence's. */
const ABBREVIATED = /(?:\b(?:EE\. UU|a\. ?m|p\. ?m|etc|S\. ?A|C\. ?V|Jr|Sr|Dr|Dra|núm|n\.º|Inc|Corp|Ltd|Co|vs|aprox|máx|mín|est)|(?:^|[\s(])\p{L})\.$/u;

/**
 * `spanish` in the house's form. `english`, when known, is what it
 * translates: some rules need it and do nothing without it.
 */
export function houseSpanish(spanish: string, english = ''): string {
  let t = spanish;
  // Names and words.
  t = irgc(t);
  t = t.replace(/(?<![\p{L}])([Ee]l|[Dd]el|al) IDF\b/gu, '$1 ejército israelí');
  t = t.replace(/\b(?:FPNUL|UNIFIL|FINUL) \((?:FPNUL|UNIFIL|FINUL)\)/g, 'FINUL');
  for (const r of nameRules) if (!r.onlyIf || r.onlyIf.test(english)) t = t.replace(r.re, () => r.es);
  for (const p of PEOPLE) t = t.replace(p.wrong, (_, l: string, tail: string) => `${l === 'L' ? 'E' : 'e'}l ${p.right}${tail}`);
  for (const c of CALQUES) {
    if (!c.from || c.to === undefined || (c.onlyIf && !c.onlyIf.test(english))) continue;
    t = typeof c.to === 'string' ? t.replace(c.from, c.to) : t.replace(c.from, c.to);
  }
  t = t.replace(/\bActualización del tracker (?=del? )/g, 'Actualización ')
    .replace(/(?<![\p{L}])([Tt])racker(s?)(?![\p{L}])(?! de terceros)/gu, (_, c: string, s: string) => `${c}ema${s}`);
  // Grammar.
  t = t.replace(/(?<![\p{L}])([Ee]) (?=[Hh]ie)/gu, (_, e: string) => (e === 'E' ? 'Y ' : 'y '))
    .replace(/(?<![\p{L}¿])y (?=(?:hi(?![ae])|i(?![aeo\s]))\p{Ll}{2}|(?:Irán|Irak|India|Indonesia|Israel|Italia|Irlanda|Islandia|Inglaterra)(?!\p{L}))/gu, 'e ')
    .replace(/\b([Pp])rimer alza\b/g, '$1rimera alza')
    .replace(/(?<![\p{L}])[Ee]l (?=(?:El|Los|Las|La) (?:Niño|Niña|Los Angeles|Angeles|Times)\b)/gu, '')
    .replace(/(?<![\p{L}])del (?=El Niño\b)/gu, 'de ').replace(/(?<![\p{L}])al (?=El Niño\b)/gu, 'a ');
  if (english) t = scheduled(t, english);
  // Figures and dates.
  t = t.replace(/(\d)[ \u00a0\u202f]%/g, '$1%');
  t = dates(t);
  t = houseQuotes(t);
  // A title that ends without a stop in English ends without one here.
  if (english && /[\p{L}\p{N}%)'"”’]$/u.test(english.trim()) && /[^.]\.$/.test(t) && !ABBREVIATED.test(t) && splitSentences(t).length === 1) t = t.slice(0, -1);
  return t;
}

// ── English ──────────────────────────────────────────────────────────────

/** Words of a text of ours (never of a quotation's own words) that have one English. */
export function houseEnglish(text: string): string {
  return text
    .replace(/\bZelensk(?:yy|iy)\b/g, 'Zelensky')
    // "Vinculado a proceso" taken word by word: no reader of English knows a person "linked to trial".
    .replace(/\b(?:formally )?linked ((?:\p{Lu}|him|her|them|three|four|eleven|\d)[^.;]{0,220}?) to (?:trial|criminal proceedings)\b/gu, 'ordered $1 to stand trial')
    .replace(/\b(?:formally )?linked to trial\b/g, 'ordered to stand trial')
    .replace(/\b(?:Formally )?Linked to Trial\b/g, 'Ordered to Stand Trial')
    .replace(/\bLINKED TO TRIAL\b/g, 'ORDERED TO STAND TRIAL')
    .replace(/\b([Tt])rial-linking ruling\b/g, (_, t: string) => `${t === 'T' ? 'O' : 'o'}rder to stand trial`)
    .replace(/\bTrial-Linking Ruling\b/g, 'Order to Stand Trial')
    .replace(/\bcontrol judge\b/g, 'pretrial judge');
}

// ── English headlines ────────────────────────────────────────────────────

const SHORT_OUTLETS: Record<string, string> = { NYT: 'New York Times', FT: 'Financial Times', AP: 'Associated Press', AFP: 'Agence France-Presse', SCMP: 'South China Morning Post', WSJ: 'Wall Street Journal' };
const TAIL = /, (?:the )?(\p{Lu}[\p{L}\p{N}&.’'/() -]{1,60}?) reports?$/u;
/** A plan, a secret or an anonymous finding rests on whoever tells it. */
const RESTS_ON_OUTLET = /\b(?:plan(?:s|ned|ning)?|prepar\w+|weigh\w*|consider\w*|secret\w*|reportedly|could|may|might|set to|to (?:warn|extend|weigh|evacuate|raise)|apparently|exclusive|unclear)\b/i;
const foldName = (s: string): string => s.normalize('NFKD').replace(/[^\p{L}\p{N}]/gu, '').toLowerCase();

/**
 * The title without ", Al Jazeera reports", when that outlet is among its own
 * sources, printed right under it. An unverified event keeps it, and so does
 * what only that outlet can answer for.
 */
export function withoutOutletTail(title: string, sources: readonly string[], unverified = false): string {
  const m = TAIL.exec(title.trim());
  if (!m || unverified) return title;
  const bare = title.trim().slice(0, m.index);
  if (RESTS_ON_OUTLET.test(bare)) return title;
  const names = m[1].split(/ and |\/| ?\(|\)/).filter(Boolean).map((n) => n.replace(/^The /, ''));
  const cited = sources.map(foldName);
  const known = names.every((n) => [n, SHORT_OUTLETS[n]].some((x) => x && cited.some((c) => c.includes(foldName(x)))));
  return known && bare.length >= 20 ? bare : title;
}
/** "Fed Hikes to 4% as Congress Averts Shutdown": every word of weight capitalised, names or not. */
export function isTitleCase(title: string): boolean {
  const words = title.split(/\s+/).slice(1).map((w) => w.replace(/^[^\p{L}\p{N}]+/u, '')).filter((w) => /^\p{L}{4,}/u.test(w));
  return words.length >= 5 && words.filter((w) => /^\p{Lu}/u.test(w)).length / words.length >= 0.8;
}

/** The same words off a Spanish title whose English lost them. */
export const withoutSpanishTail = (title: string): string =>
  title.replace(/,? (?:según|(?:de acuerdo|conforme) (?:con|a)|(?:informan?|informó|informaron|reportan?|reportó|reportaron|dicen?|señala)) (?:(?:el|la|los|las) )?(?:(?:reporte|informe)s? de )?(?:\p{Lu}[\p{L}\p{N}&.’'/-]*|and|y|de|of|the|la)(?: (?:\p{Lu}[\p{L}\p{N}&.’'/-]*|\d+|and|y|de|of|the|la))*(?: \([^)]*\))?$/u, '');
