/**
 * Keyless public data sources for KPIs (scripts/kpi-data/).
 *
 * Each source turns a mapping's `source` spec into one URL and parses that
 * URL's body into an observation: a number and the date it is for. Pure: the
 * CLI does the fetching, the tests feed fixtures. Every source here answers
 * without a key or a registration (checked 2026-12-20):
 *
 *   bis-policy-rate  BIS central bank policy rates (WS_CBPOL), daily, CSV —
 *                    Banxico, the Fed (mid-point of the target range), BOJ, …
 *   ecb              ECB Data Portal, any series key, CSV
 *   frankfurter      ECB reference exchange rates via api.frankfurter.dev
 *   worldbank        World Bank indicators API, latest non-empty year
 *   imf              IMF DataMapper (WEO), a given year (projections included)
 *   eurostat         Eurostat dissemination API, JSON-stat, latest period
 *   unhcr            UNHCR Refugee Data Finder population API, latest year
 *   nyfed-target     New York Fed, the FOMC target range in force (mid-point)
 *   boe-bank-rate    Bank of England database, Bank Rate by day, CSV
 *   usgs-count       USGS earthquake catalogue, count over the last N days
 *   fred             St. Louis Fed graph CSV (no key, unlike FRED's API): EIA
 *                    oil and pump prices, BLS and BEA indexes, Treasury yields
 *   treasury-debt    US Treasury Fiscal Data, "Debt to the Penny"
 *
 * Where the series says what the figure was before, the observation carries
 * it (`previous`): the change a card shows is then the publisher's own, not
 * the difference with whatever another source had written there. On
 * 2026-12-24 Brazil "lost" 3.6 million people that way.
 *
 * Not here, because they need a key: FRED's API, EIA, ACLED, Banxico SIE (its API
 * answers "Token inválido" without one), BLS v2 (v1 is keyless but shares a
 * 25-request daily quota per IP, and was exhausted when tested).
 */

export type SourceSpec =
  | { type: 'bis-policy-rate'; area: string }
  | { type: 'ecb'; flow: string; key: string }
  | { type: 'frankfurter'; base: string; quote: string }
  | { type: 'worldbank'; country: string; indicator: string }
  | { type: 'imf'; indicator: string; country: string; year: number }
  | { type: 'eurostat'; dataset: string; filters: Record<string, string> }
  | { type: 'unhcr'; coo: string; coa?: string; fields: string[] }
  | { type: 'nyfed-target' }
  | { type: 'boe-bank-rate' }
  | { type: 'usgs-count'; days: number; minMagnitude: number }
  /** `transformation: 'pc1'` is the change against a year earlier; `monthly` series are dated by their month. */
  | { type: 'fred'; series: string; transformation?: 'pc1'; monthly?: boolean }
  | { type: 'treasury-debt' };

export interface Observation {
  value: number;
  /** ISO date (YYYY-MM-DD) the figure is for; a year-only figure is dated 31 Dec. */
  date: string;
  /** Human period for the source line: "2025", "Dec 15, 2026", "2026 (IMF projection)". */
  period: string;
  /** What the same series said before, and how a reader is told when: "since Dec 10, 2026", "vs 2024". */
  previous?: { value: number; period: string };
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "Dec 15, 2026": no card shows an ISO date. */
export const readerDay = (iso: string): string => `${MONTHS[Number(iso.slice(5, 7)) - 1]} ${Number(iso.slice(8, 10))}, ${iso.slice(0, 4)}`;
const readerMonth = (iso: string): string => `${MONTHS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;

export class SourceError extends Error {}

/** Minimal RFC 4180 CSV parser: quoted fields with commas, doubled quotes and newlines. */
export function parseCsv(text: string): Array<Record<string, string>> {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      field = '';
      if (row.some((f) => f !== '')) rows.push(row);
      row = [];
    } else field += c;
  }
  if (field !== '' || row.length) {
    row.push(field);
    if (row.some((f) => f !== '')) rows.push(row);
  }
  const [header, ...body] = rows;
  if (!header) return [];
  return body.map((r) => Object.fromEntries(header.map((h, i) => [h.trim(), (r[i] ?? '').trim()])));
}

const isoDate = (s: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(s);

interface Point { date: string; value: number }

/** Dated values on or before `today`, newest first (a central bank publishes a change before it takes effect). */
function pointsTo(rows: Array<Record<string, string>>, dateKey: string, valueKey: string, today: string): Point[] {
  const points = rows
    .filter((r) => (r[valueKey] ?? '') !== '')
    .map((r) => ({ date: r[dateKey], value: Number(r[valueKey]) }))
    .filter((o) => isoDate(o.date) && o.date <= today && Number.isFinite(o.value))
    .sort((a, b) => (a.date < b.date ? 1 : -1));
  if (!points.length) throw new SourceError('no observation dated today or earlier');
  return points;
}

/** A policy rate: what it is, and since when. */
function rateObservation(points: Point[]): Observation {
  const [latest] = points;
  const i = points.findIndex((p) => p.value !== latest.value);
  return {
    value: latest.value, date: latest.date, period: readerDay(latest.date),
    ...(i > 0 ? { previous: { value: points[i].value, period: `since ${readerDay(points[i - 1].date)}` } } : {}),
  };
}

/** A price or an index: against the reading of four weeks before, or the month before. */
function movingObservation(points: Point[], monthly = false): Observation {
  const [latest] = points;
  const say = monthly ? readerMonth : readerDay;
  const before = Date.parse(latest.date) - 28 * 86_400_000;
  const old = points.find((p) => Date.parse(p.date) <= before);
  return { value: latest.value, date: latest.date, period: say(latest.date), ...(old ? { previous: { value: old.value, period: `vs ${say(old.date)}` } } : {}) };
}

const daysBefore = (today: string, n: number): string => new Date(Date.parse(`${today}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);

function num(v: unknown): number {
  if (typeof v === 'number') return v;
  if (typeof v === 'string' && v.trim() !== '' && v.trim() !== '-') return Number(v);
  return 0;
}

/** URL for a spec. `today` is YYYY-MM-DD (USGS counts back from it). */
export function sourceUrl(s: SourceSpec, today: string): string {
  const enc = encodeURIComponent;
  switch (s.type) {
    case 'bis-policy-rate':
      return `https://stats.bis.org/api/v1/data/WS_CBPOL/D.${enc(s.area)}/all?lastNObservations=400&format=csv`;
    case 'ecb':
      return `https://data-api.ecb.europa.eu/service/data/${enc(s.flow)}/${enc(s.key)}?lastNObservations=30&format=csvdata`;
    case 'frankfurter':
      return `https://api.frankfurter.dev/v1/${daysBefore(today, 40)}..${today}?base=${enc(s.base)}&symbols=${enc(s.quote)}`;
    case 'worldbank':
      return `https://api.worldbank.org/v2/country/${enc(s.country)}/indicator/${enc(s.indicator)}?format=json&mrnev=2`;
    case 'imf':
      return `https://www.imf.org/external/datamapper/api/v1/${enc(s.indicator)}/${enc(s.country)}`;
    case 'eurostat': {
      const q = Object.entries(s.filters).map(([k, v]) => `${enc(k)}=${enc(v)}`).join('&');
      return `https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/${enc(s.dataset)}?${q}${q ? '&' : ''}lastTimePeriod=1`;
    }
    case 'unhcr': {
      const year = Number(today.slice(0, 4));
      return `https://api.unhcr.org/population/v1/population/?limit=20&yearFrom=${year - 3}&yearTo=${year}&coo=${enc(s.coo)}${s.coa ? `&coa=${enc(s.coa)}` : ''}&cf_type=ISO`;
    }
    case 'nyfed-target':
      return 'https://markets.newyorkfed.org/api/rates/unsecured/effr/last/1.json';
    case 'boe-bank-rate': {
      const [y, m, d] = today.split('-');
      return `https://www.bankofengland.co.uk/boeapps/database/_iadb-fromshowcolumns.asp?csv.x=yes&Datefrom=01/Jan/${Number(y) - 1}&Dateto=${d}/${MONTHS[Number(m) - 1]}/${y}&SeriesCodes=IUDBEDR&CSVF=TN&UsingCodes=Y&VPD=Y&VFD=N`;
    }
    case 'usgs-count': {
      const from = new Date(Date.parse(`${today}T00:00:00Z`) - s.days * 86_400_000).toISOString().slice(0, 10);
      return `https://earthquake.usgs.gov/fdsnws/event/1/count?starttime=${from}&endtime=${today}&minmagnitude=${s.minMagnitude}`;
    }
    case 'fred':
      return `https://fred.stlouisfed.org/graph/fredgraph.csv?id=${enc(s.series)}&cosd=${daysBefore(today, 200)}${s.transformation ? `&transformation=${s.transformation}` : ''}`;
    case 'treasury-debt':
      return 'https://api.fiscaldata.treasury.gov/services/api/fiscal_service/v2/accounting/od/debt_to_penny?fields=record_date,tot_pub_debt_out_amt&sort=-record_date&page%5Bsize%5D=30';
  }
}

/** The World Bank's pages take two-letter codes; the API, three. */
const WB_PAGE: Record<string, string> = { BRA: 'BR', DEU: 'DE', IND: 'IN', IRN: 'IR', JPN: 'JP', ZAF: 'ZA', TUR: 'TR', GBR: 'GB', SAU: 'SA', EUU: 'EU' };

/** The page a reader opens to see the figure (its KPI's `sourceUrl`): the publisher's own where there is one, else what the API answers. */
export function publicUrl(s: SourceSpec, today: string): string {
  const enc = encodeURIComponent;
  switch (s.type) {
    case 'bis-policy-rate':
      return `https://data.bis.org/topics/CBPOL/BIS,WS_CBPOL,1.0/D.${enc(s.area)}`;
    case 'ecb':
      return `https://data.ecb.europa.eu/data/datasets/${enc(s.flow)}/${enc(s.flow)}.${enc(s.key)}`;
    case 'worldbank':
      return `https://data.worldbank.org/indicator/${enc(s.indicator)}${WB_PAGE[s.country] ? `?locations=${WB_PAGE[s.country]}` : ''}`;
    case 'imf':
      return `https://www.imf.org/external/datamapper/${enc(s.indicator)}@WEO/${enc(s.country)}`;
    case 'eurostat':
      return `https://ec.europa.eu/eurostat/databrowser/view/${enc(s.dataset)}/default/table`;
    case 'unhcr':
      return 'https://www.unhcr.org/refugee-statistics/';
    case 'fred':
      return `https://fred.stlouisfed.org/series/${enc(s.series)}`;
    case 'treasury-debt':
      return 'https://fiscaldata.treasury.gov/datasets/debt-to-the-penny/debt-to-the-penny';
    case 'nyfed-target':
      return 'https://www.newyorkfed.org/markets/reference-rates/effr';
    case 'boe-bank-rate':
      return 'https://www.bankofengland.co.uk/monetary-policy/the-interest-rate-bank-rate';
    case 'frankfurter':
    case 'usgs-count':
      return sourceUrl(s, today);
  }
}

/** Parse a source's response body into one observation; throws SourceError on anything unexpected. */
export function parseSource(s: SourceSpec, body: string, today: string): Observation {
  const json = (): unknown => {
    try {
      return JSON.parse(body);
    } catch {
      throw new SourceError('not JSON');
    }
  };
  switch (s.type) {
    case 'bis-policy-rate':
    case 'ecb':
      return rateObservation(pointsTo(parseCsv(body), 'TIME_PERIOD', 'OBS_VALUE', today));
    case 'fred': {
      const rows = parseCsv(body);
      const column = Object.keys(rows[0] ?? {}).find((k) => k !== 'observation_date' && k !== 'DATE') ?? '';
      const dateKey = rows[0] && 'DATE' in rows[0] ? 'DATE' : 'observation_date';
      return movingObservation(pointsTo(rows, dateKey, column, today), s.monthly);
    }
    case 'treasury-debt': {
      const d = json() as { data?: Array<Record<string, string>> };
      return movingObservation(pointsTo(d.data ?? [], 'record_date', 'tot_pub_debt_out_amt', today));
    }
    case 'frankfurter': {
      const d = json() as { rates?: Record<string, Record<string, number>> };
      const rows = Object.entries(d.rates ?? {}).map(([date, r]) => ({ date, value: String(r?.[s.quote] ?? '') }));
      if (!rows.some((r) => r.value)) throw new SourceError(`no ${s.base}/${s.quote} rate`);
      return movingObservation(pointsTo(rows, 'date', 'value', today));
    }
    case 'worldbank': {
      const d = json();
      const rows = Array.isArray(d) && Array.isArray(d[1]) ? (d[1] as Array<{ date?: string; value?: number | null }>) : [];
      const [r, before] = rows.filter((x) => typeof x.value === 'number' && /^\d{4}$/.test(x.date ?? '')).sort((a, b) => (a.date! < b.date! ? 1 : -1));
      if (!r) throw new SourceError('no value');
      return { value: r.value as number, date: `${r.date}-12-31`, period: r.date!, ...(before ? { previous: { value: before.value as number, period: `vs ${before.date}` } } : {}) };
    }
    case 'imf': {
      const d = json() as { values?: Record<string, Record<string, Record<string, number>>> };
      const v = d.values?.[s.indicator]?.[s.country]?.[String(s.year)];
      if (typeof v !== 'number') throw new SourceError(`no ${s.indicator} ${s.country} ${s.year}`);
      const projection = s.year >= Number(today.slice(0, 4));
      const before = d.values?.[s.indicator]?.[s.country]?.[String(s.year - 1)];
      return {
        value: v, date: `${s.year}-12-31`, period: projection ? `${s.year} projection` : String(s.year),
        ...(typeof before === 'number' ? { previous: { value: before, period: `vs ${s.year - 1}` } } : {}),
      };
    }
    case 'eurostat': {
      const d = json() as { value?: Record<string, number>; dimension?: { time?: { category?: { index?: Record<string, number> } } } };
      const times = Object.entries(d.dimension?.time?.category?.index ?? {}).sort((a, b) => b[1] - a[1]);
      const v = d.value?.['0'];
      if (typeof v !== 'number' || !times.length) throw new SourceError('no value');
      const period = times[0][0];
      const m = /^(\d{4})(?:-(\d{2}))?/.exec(period);
      const date = m ? (m[2] ? `${m[1]}-${m[2]}-28` : `${m[1]}-12-31`) : today;
      return { value: v, date, period };
    }
    case 'unhcr': {
      const d = json() as { items?: Array<Record<string, unknown>> };
      const items = (d.items ?? []).filter((i) => typeof i.year === 'number');
      if (!items.length) throw new SourceError('no rows');
      const year = Math.max(...items.map((i) => i.year as number));
      const totalOf = (y: number) => items.filter((i) => i.year === y).reduce((sum, r) => sum + s.fields.reduce((a, f) => a + num(r[f]), 0), 0);
      const value = totalOf(year);
      const before = totalOf(year - 1);
      if (!(value > 0)) throw new SourceError('zero total');
      // The current year's rows are UNHCR's mid-year figures.
      const mid = year >= Number(today.slice(0, 4));
      return { value, date: mid ? `${year}-06-30` : `${year}-12-31`, period: mid ? `mid-${year}` : `end-${year}`, ...(before > 0 ? { previous: { value: before, period: `vs end-${year - 1}` } } : {}) };
    }
    case 'nyfed-target': {
      const r = (json() as { refRates?: Array<{ effectiveDate?: string; targetRateFrom?: number; targetRateTo?: number }> }).refRates?.[0];
      if (!r?.effectiveDate || typeof r.targetRateFrom !== 'number' || typeof r.targetRateTo !== 'number') throw new SourceError('no target range');
      return { value: (r.targetRateFrom + r.targetRateTo) / 2, date: r.effectiveDate, period: r.effectiveDate };
    }
    case 'boe-bank-rate': {
      const row = parseCsv(body).filter((r) => r.IUDBEDR).at(-1);
      const [d, m, y] = row?.DATE.split(' ') ?? [];
      const date = `${y}-${String(MONTHS.indexOf(m) + 1).padStart(2, '0')}-${d?.padStart(2, '0')}`;
      if (!row || !isoDate(date) || date > today) throw new SourceError('no Bank Rate');
      return { value: Number(row.IUDBEDR), date, period: date };
    }
    case 'usgs-count': {
      const n = Number(body.trim());
      if (!Number.isInteger(n) || n < 0) throw new SourceError('not a count');
      return { value: n, date: today, period: `${s.days} days to ${today}` };
    }
  }
}
