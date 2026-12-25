/**
 * figure-fr-pt.ts — what figure-es.ts does, in French and Portuguese: a figure
 * as the data writes it ("2,874 km²", "~$145 billion", "Up to 13 killed") with
 * the page's own separators and words, or nothing.
 *
 * "1,454" is one comma four to a French reader, and 317 of the 1,655 figures
 * of the French pages were written so; the deforestation of the Amazon read as
 * less than 3 km² in Portuguese (24 Dec 2026). One word outside the lists and
 * the answer is undefined: the page then shows the English and marks it.
 *
 * Pure.
 */
type L = 'fr' | 'pt';

const THIN = '\u202f';
const NUMBER = '\\d{1,3}(?:,\\d{3})+(?:\\.\\d+)?|\\d+(?:\\.\\d+)?';
const MONTHS: Record<L, string[]> = {
  fr: ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'],
  pt: ['jan.', 'fev.', 'mar.', 'abr.', 'mai.', 'jun.', 'jul.', 'ago.', 'set.', 'out.', 'nov.', 'dez.'],
};
const EN_MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MONTH = '(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\\.?';

/** [one, many] of a scale. Money takes the short form in French: "145 Md$". */
const SCALES: Record<string, Record<L, [string, string]> & { money: string }> = {
  million: { fr: ['million', 'millions'], pt: ['milhão', 'milhões'], money: 'M$' },
  billion: { fr: ['milliard', 'milliards'], pt: ['bilhão', 'bilhões'], money: 'Md$' },
  trillion: { fr: ['billion', 'billions'], pt: ['trilhão', 'trilhões'], money: 'Md$' },
};
const SCALE: Record<string, string> = { million: 'million', m: 'million', billion: 'billion', bn: 'billion', b: 'billion', trillion: 'trillion', tn: 'trillion', t: 'trillion' };

/** What a count counts: [fr one, fr many, pt one, pt many]. */
const COUNTED: Record<string, [string, string, string, string]> = {
  killed: ['mort', 'morts', 'morto', 'mortos'], dead: ['mort', 'morts', 'morto', 'mortos'], deaths: ['décès', 'décès', 'morte', 'mortes'], death: ['décès', 'décès', 'morte', 'mortes'], fatalities: ['décès', 'décès', 'morte', 'mortes'],
  injured: ['blessé', 'blessés', 'ferido', 'feridos'], wounded: ['blessé', 'blessés', 'ferido', 'feridos'], missing: ['disparu', 'disparus', 'desaparecido', 'desaparecidos'], displaced: ['déplacé', 'déplacés', 'deslocado', 'deslocados'],
  arrested: ['arrêté', 'arrêtés', 'preso', 'presos'], detained: ['détenu', 'détenus', 'detido', 'detidos'], evacuated: ['évacué', 'évacués', 'evacuado', 'evacuados'], hospitalized: ['hospitalisé', 'hospitalisés', 'hospitalizado', 'hospitalizados'],
  confirmed: ['confirmé', 'confirmés', 'confirmado', 'confirmados'], civilians: ['civil', 'civils', 'civil', 'civis'], soldiers: ['soldat', 'soldats', 'soldado', 'soldados'], troops: ['soldat', 'soldats', 'soldado', 'soldados'], children: ['enfant', 'enfants', 'criança', 'crianças'],
  people: ['personne', 'personnes', 'pessoa', 'pessoas'], families: ['famille', 'familles', 'família', 'famílias'], households: ['ménage', 'ménages', 'domicílio', 'domicílios'], refugees: ['réfugié', 'réfugiés', 'refugiado', 'refugiados'], migrants: ['migrant', 'migrants', 'migrante', 'migrantes'],
  case: ['cas', 'cas', 'caso', 'casos'], cases: ['cas', 'cas', 'caso', 'casos'], country: ['pays', 'pays', 'país', 'países'], countries: ['pays', 'pays', 'país', 'países'], states: ['État', 'États', 'estado', 'estados'],
  year: ['an', 'ans', 'ano', 'anos'], years: ['an', 'ans', 'ano', 'anos'], month: ['mois', 'mois', 'mês', 'meses'], months: ['mois', 'mois', 'mês', 'meses'], week: ['semaine', 'semaines', 'semana', 'semanas'], weeks: ['semaine', 'semaines', 'semana', 'semanas'],
  day: ['jour', 'jours', 'dia', 'dias'], days: ['jour', 'jours', 'dia', 'dias'], hour: ['heure', 'heures', 'hora', 'horas'], hours: ['heure', 'heures', 'hora', 'horas'],
  points: ['point', 'points', 'ponto', 'pontos'], seats: ['siège', 'sièges', 'cadeira', 'cadeiras'], votes: ['voix', 'voix', 'voto', 'votos'], matches: ['match', 'matchs', 'jogo', 'jogos'], barrels: ['baril', 'barils', 'barril', 'barris'], ships: ['navire', 'navires', 'navio', 'navios'], vessels: ['navire', 'navires', 'navio', 'navios'], homes: ['logement', 'logements', 'casa', 'casas'], tonnes: ['tonne', 'tonnes', 'tonelada', 'toneladas'], tons: ['tonne', 'tonnes', 'tonelada', 'toneladas'],
};
const COUNTED_WORD = Object.keys(COUNTED).sort((a, b) => b.length - a.length).join('|');

/** Whole phrases, longest first: [en, fr, pt]. */
const PHRASES = ([
  ['tens of thousands', 'des dizaines de milliers', 'dezenas de milhares'], ['hundreds of thousands', 'des centaines de milliers', 'centenas de milhares'], ['tens of millions', 'des dizaines de millions', 'dezenas de milhões'],
  ['hundreds', 'des centaines', 'centenas'], ['thousands', 'des milliers', 'milhares'], ['dozens', 'des dizaines', 'dezenas'], ['millions', 'des millions', 'milhões'],
  ['not yet established', 'pas encore établi', 'ainda não estabelecido'], ['not reported', 'non communiqué', 'não informado'], ['none reported', 'aucun signalé', 'nenhum relatado'], ['not applicable', 'sans objet', 'não se aplica'], ['n/a', 'nd', 'n/d'],
  ['unknown', 'inconnu', 'desconhecido'], ['unconfirmed', 'non confirmé', 'não confirmado'], ['undetermined', 'indéterminé', 'indeterminado'], ['contested', 'contesté', 'contestado'], ['disputed', 'contesté', 'contestado'], ['ongoing', 'en cours', 'em curso'], ['none', 'aucun', 'nenhum'],
  ['provisional', 'provisoire', 'provisório'], ['preliminary', 'provisoire', 'preliminar'], ['concluded', 'terminé', 'concluído'], ['completed', 'achevé', 'concluído'], ['active', 'actif', 'ativo'], ['suspended', 'suspendu', 'suspenso'], ['closed', 'fermé', 'fechado'], ['open', 'ouvert', 'aberto'], ['pending', 'en attente', 'pendente'], ['approved', 'approuvé', 'aprovado'], ['yes', 'oui', 'sim'], ['no', 'non', 'não'],
  ['at least', 'au moins', 'pelo menos'], ['up to', 'jusqu’à', 'até'], ['more than', 'plus de', 'mais de'], ['fewer than', 'moins de', 'menos de'], ['less than', 'moins de', 'menos de'], ['over', 'plus de', 'mais de'], ['nearly', 'près de', 'quase'], ['almost', 'près de', 'quase'],
  ['approximately', 'environ', 'cerca de'], ['approx\\.?', 'environ', 'cerca de'], ['about', 'environ', 'cerca de'], ['around', 'environ', 'cerca de'], ['roughly', 'environ', 'cerca de'],
  ['est\\.', 'est.', 'est.'], ['official estimate', 'estimation officielle', 'estimativa oficial'], ['official', 'chiffre officiel', 'número oficial'], ['estimates?', 'estimation', 'estimativa'], ['estimated', 'est.', 'est.'], ['both sides', 'les deux camps', 'os dois lados'], ['all sides', 'tous les camps', 'todos os lados'], ['cumulative', 'cumulé', 'acumulado'],
  ['per year', 'par an', 'por ano'], ['a year', 'par an', 'por ano'], ['annually', 'par an', 'por ano'], ['per day', 'par jour', 'por dia'], ['per month', 'par mois', 'por mês'], ['yoy', 'sur un an', 'em um ano'], ['y/y', 'sur un an', 'em um ano'], ['year[- ]over[- ]year', 'sur un an', 'em um ano'], ['year[- ]on[- ]year', 'sur un an', 'em um ano'], ['qoq', 'sur un trimestre', 'no trimestre'], ['q/q', 'sur un trimestre', 'no trimestre'], ['mom', 'sur un mois', 'no mês'], ['m/m', 'sur un mois', 'no mês'],
  ['unchanged', 'inchangé', 'sem mudança'], ['no change', 'inchangé', 'sem mudança'], ['projected', 'projection', 'projeção'], ['forecast', 'prévision', 'previsão'], ['record high', 'record', 'recorde'], ['percentage points', 'points', 'pontos percentuais'],
  ['of gdp', 'du PIB', 'do PIB'], ['of households', 'des ménages', 'dos domicílios'], ['of the population', 'de la population', 'da população'], ['of population', 'de la population', 'da população'], ['of capacity', 'de la capacité', 'da capacidade'], ['of votes', 'des voix', 'dos votos'], ['per barrel', 'le baril', 'por barril'],
  ['as of', 'au', 'em'], ['total', 'au total', 'no total'], ['since', 'depuis', 'desde'], ['and', 'et', 'e'], ['of', 'sur', 'de'], ['in', 'en', 'em'], ['vs\\.?', 'contre', 'contra'],
] as [string, string, string][]).sort((a, b) => b[0].length - a[0].length).map(([en, fr, pt]) => ({ re: new RegExp(`(?<![\\p{L}\\d])${en}(?![\\p{L}])`, 'giu'), fr, pt }));

/** Written the same in both. */
const SAME = /^(?:US|M|pp|pts|pb|km|kg|m|cm|mm|kWh|MWh|GWh|TWh|kW|MW|GW|TW|GB|TB|ha|C|bpd|est|EUR|USD|MXN|RUB|TRY|ILS|BRL|R|[IVX]+)$/;

const OPEN = '\u0001';
const SHUT = '\u0002';
const done = (s: string): string => `${OPEN}${s}${SHUT}`;

/** "1,234.5" → "1 234,5" / "1.234,5". */
export function numberIn(n: string, locale: L): string {
  const [int, dec] = n.split('.');
  return `${int.replace(/,/g, locale === 'fr' ? THIN : '.')}${dec === undefined ? '' : `,${dec}`}`;
}

export function figureIn(text: string, locale: L): string | undefined {
  const n = (x: string): string => numberIn(x, locale);
  const fr = locale === 'fr';
  /** Singular under two in French ("1,5 million"), and in Portuguese too. */
  const one = (x: string): boolean => Number(x.replace(/,/g, '')) < 2;
  let s = text;
  // Money and scales first: "$2.5–3 billion", "21.9 million families", "$85.2".
  s = s.replace(new RegExp(`(?:\\bUSD |\\bUS)?(?<![A-Z])(\\$?)(${NUMBER})(\\+?)(?:(\\s?[–-]\\s?)\\$?(${NUMBER})(\\+?))?\\s?([Mm]illion|[Bb]illion|[Tt]rillion|bn|tn|[MBT](?![\\p{L}]))(\\+?)(?: USD\\b)?(?:\\s(${COUNTED_WORD})(?![\\p{L}]))?`, 'gu'),
    (_, usd: string, a: string, pa: string, dash: string | undefined, b: string | undefined, pb: string | undefined, word: string, after: string, noun: string | undefined) => {
      const scale = SCALES[SCALE[word.toLowerCase()]];
      const figure = `${n(a)}${b ? `${dash!.trim()}${n(b)}` : ''}${pa || pb || after ? '+' : ''}`;
      // "3.7 trillion dollars" is 3 700 milliards: "billion" is another number to an English reader.
      const thousands = (x: string): string => n(Number((Number(x.replace(/,/g, '')) * 1000).toFixed(3)).toLocaleString('en-US'));
      if (usd && !noun && fr && scale === SCALES.trillion) return done(`${thousands(a)}${b ? `${dash!.trim()}${thousands(b)}` : ''}${pa || pb || after ? '+' : ''}${THIN}Md$`);
      if (usd && !noun) return done(fr ? `${figure}${THIN}${scale.money}` : `US$ ${figure} ${scale.pt[one(b ?? a) ? 0 : 1]}`);
      const many = `${figure} ${scale[locale][one(b ?? a) ? 0 : 1]}`;
      return done(noun ? `${many} ${fr && /^[aeiouhéÉ]/i.test(COUNTED[noun.toLowerCase()][1]) ? 'd’' : 'de '}${COUNTED[noun.toLowerCase()][fr ? 1 : 3]}` : many);
    });
  s = s.replace(new RegExp(`(?<![A-Z])\\$(${NUMBER})(\\+?)(?:(\\s?[–-]\\s?)\\$?(${NUMBER}))?`, 'g'), (_, a: string, plus: string, dash?: string, b?: string) => {
    const figure = `${n(a)}${plus}${b ? `${dash!.trim()}${n(b)}` : ''}`;
    return done(fr ? `${figure}${THIN}$` : `US$ ${figure}`);
  });
  // Dates, before their numbers are taken for counts.
  const month = (m: string): string => MONTHS[locale][EN_MONTHS.indexOf(m.slice(0, 3).toLowerCase())];
  const free = (re: RegExp, how: (...m: string[]) => string): void => {
    s = s.replace(re, (...args) => {
      const at = args.findIndex((x) => typeof x === 'number');
      const before = (args[at + 1] as string).slice(0, args[at] as number);
      return before.lastIndexOf(OPEN) > before.lastIndexOf(SHUT) ? (args[0] as string) : how(...(args.slice(0, at) as string[]));
    });
  };
  free(new RegExp(`\\b${MONTH}\\s(\\d{1,2})\\s?[–-]\\s?(\\d{1,2})(?:,\\s(\\d{4}))?(?!\\d)`, 'g'), (_, m, d1, d2, y) => done(`${d1}–${d2} ${month(m)}${y ? ` ${y}` : ''}`));
  free(new RegExp(`\\b${MONTH}\\s(\\d{1,2})(?:,\\s(\\d{4}))?(?!\\d)`, 'g'), (_, m, d, y) => done(`${d} ${month(m)}${y ? ` ${y}` : ''}`));
  free(new RegExp(`\\b${MONTH}(?=\\s\\d{4}|[–-])`, 'g'), (_, m) => done(month(m)));
  free(new RegExp(`(${NUMBER})(\\+?)(?:\\s|-)(${COUNTED_WORD})(?![\\p{L}])`, 'giu'), (_, x, plus, w) => {
    const [f1, f2, p1, p2] = COUNTED[w.toLowerCase()];
    const single = x === '1' && !plus;
    return done(`${n(x)}${plus} ${fr ? (single ? f1 : f2) : single ? p1 : p2}`);
  });
  free(new RegExp(NUMBER, 'g'), (x) => done(n(x)));
  free(/\/(yr|year|day|month|mo|bbl|barrel)\b/gi, (_, w) => done({ y: fr ? ' par an' : ' por ano', d: fr ? ' par jour' : ' por dia', m: fr ? ' par mois' : ' por mês', b: fr ? ' le baril' : ' por barril' }[w[0].toLowerCase()]!));
  for (const p of PHRASES) {
    s = s.replace(p.re, (m, at: number, whole: string) => {
      const before = whole.slice(0, at);
      if (before.lastIndexOf(OPEN) > before.lastIndexOf(SHUT)) return m;
      const said = p[locale];
      return done(/^[A-Z]/.test(m) && !/[\p{L}\d]/u.test(before) ? said[0].toUpperCase() + said.slice(1) : said);
    });
  }
  const left = s.replace(new RegExp(`${OPEN}[^${SHUT}]*${SHUT}`, 'g'), ' ').match(/\p{L}[\p{L}'’]*/gu) ?? [];
  if (left.some((w) => !SAME.test(w))) return undefined;
  s = s.replace(new RegExp(`[${OPEN}${SHUT}]`, 'g'), '').replace(/ {2,}/g, ' ').trim();
  return fr ? s.replace(/(\d)\s?%/g, `$1${THIN}%`) : s;
}
