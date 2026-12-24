/**
 * ontology/statements-display.ts — what PoliticalGrid says under a role the
 * dated statements decide (statements-roles.ts):
 *
 *   current → "In office since Dec 10, 2026 · Source: Times of Israel"
 *   former  → badge "No longer in office" and
 *             "Head of government of Israel since Dec 10, 2026: Gadi Eisenkot · Source: …"
 *
 * The free-text role stays as written (it is the tracker's prose, often the
 * context of a quote); the note is the checked fact beside it. A conflict
 * (the role was asserted after the statement) shows nothing: the monitor
 * lists it for a person. Pure; labels for en/es/fr/pt live here so the
 * shared translation table is not touched for four strings.
 */
import type { Period, StatementProperty } from './statements';
import type { RoleStatus } from './statements-roles';

type Lang = 'en' | 'es' | 'fr' | 'pt';

const LABELS: Record<Lang, { since: string; former: string; source: string; office: Record<'headOfState' | 'headOfGovernment', string>; of: string }> = {
  en: { since: 'In office since {date}', former: 'No longer in office', source: 'Source', office: { headOfState: 'Head of state', headOfGovernment: 'Head of government' }, of: '{office} of {country} since {date}: {holder}' },
  es: { since: 'En el cargo desde el {date}', former: 'Ya no ocupa el cargo', source: 'Fuente', office: { headOfState: 'Jefatura de Estado', headOfGovernment: 'Jefatura de gobierno' }, of: '{office} de {country} desde el {date}: {holder}' },
  fr: { since: 'En fonction depuis le {date}', former: 'N’est plus en fonction', source: 'Source', office: { headOfState: 'Chef de l’État', headOfGovernment: 'Chef du gouvernement' }, of: '{office} ({country}) depuis le {date} : {holder}' },
  pt: { since: 'No cargo desde {date}', former: 'Não ocupa mais o cargo', source: 'Fonte', office: { headOfState: 'Chefe de Estado', headOfGovernment: 'Chefe de governo' }, of: '{office} de {country} desde {date}: {holder}' },
};

const fill = (s: string, vars: Record<string, string>) => s.replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? '');

export function formatDay(day: string, locale: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(d);
}

export interface PoliticalNote {
  kind: 'current' | 'former';
  /** Badge text, former only. */
  badge?: string;
  text: string;
  source: { name: string; url: string } | null;
  sourceLabel: string;
}

/** The best source of a period: lowest tier, then the first recorded. */
function bestSource(p: Period): { name: string; url: string } | null {
  const s = [...p.sources].sort((a, b) => a.tier - b.tier)[0];
  return s ? { name: s.name, url: s.url } : null;
}

/**
 * "Head of government, Hungary, since May 9, 2026" beside a person's name
 * (event and entity pages). The Spanish names the office and not its holder,
 * whose gender the statements do not record.
 */
export function officeLine(held: { property: 'headOfState' | 'headOfGovernment'; country: string; since: string }, locale: 'en' | 'es'): string {
  const date = formatDay(held.since, locale);
  return `${LABELS[locale].office[held.property]}, ${held.country}, ${locale === 'es' ? 'desde el' : 'since'} ${date}`;
}

/** The same fact on the country's page, beside its holder's name: "Head of government" … "since Dec 10, 2026". */
export function countryOffice(property: 'headOfState' | 'headOfGovernment', since: string, locale: 'en' | 'es'): { office: string; since: string } {
  return { office: LABELS[locale].office[property], since: `${locale === 'es' ? 'desde el' : 'since'} ${formatDay(since, locale)}` };
}

export function politicalNote(status: RoleStatus, locale: string, countryLabel: (qid: string, locale: string) => string): PoliticalNote | null {
  if (status.kind !== 'current' && status.kind !== 'former') return null;
  const lang: Lang = (['en', 'es', 'fr', 'pt'] as const).includes(locale as Lang) ? (locale as Lang) : 'en';
  const L = LABELS[lang];
  const date = formatDay(status.period.validFrom, lang);
  const source = bestSource(status.period);
  if (status.kind === 'current') return { kind: 'current', text: fill(L.since, { date }), source, sourceLabel: L.source };
  const holder = status.period.value.type === 'item' ? status.period.value.label : '';
  const prop = status.claim.property as Extract<StatementProperty, 'headOfState' | 'headOfGovernment'>;
  return {
    kind: 'former',
    badge: L.former,
    text: fill(L.of, { office: L.office[prop], country: countryLabel(status.country, lang), date, holder }),
    source,
    sourceLabel: L.source,
  };
}
