import { describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { applyObservation, formatValue, leadingNumber, spliceKpi, type Mapping } from './apply';
import { parseCsv, parseSource, sourceUrl, SourceError, type SourceSpec } from './sources';
import { readMappings, readSeriesMappings, restoreFed, runUpdate } from './cli';
import { parseSeries, seriesCard, seriesUrls, type SeriesMapping } from './series';
import { figureEs } from '../../src/lib/figure-es';
import type { KpiItem } from '../../src/lib/schemas';

const fx = (name: string) => readFileSync(join(import.meta.dirname, 'fixtures', name), 'utf8');
const TODAY = '2026-12-20';

describe('sources (fixtures recorded 2026-12-20)', () => {
  it('BIS: the policy rate and its date, through a CSV with quoted commas', () => {
    expect(parseSource({ type: 'bis-policy-rate', area: 'JP' }, fx('bis-jp.csv'), TODAY)).toEqual({ value: 1.25, date: '2026-12-15', period: 'Dec 15, 2026' });
  });

  it('ECB: never a change dated after today (2.75 % takes effect on 23 Dec)', () => {
    expect(parseSource({ type: 'ecb', flow: 'FM', key: 'B.U2.EUR.4F.KR.DFR.LEV' }, fx('ecb-dfr.csv'), TODAY)).toMatchObject({ value: 2.5, date: '2026-09-16' });
    expect(parseSource({ type: 'ecb', flow: 'FM', key: 'x' }, fx('ecb-dfr.csv'), '2026-12-23')).toMatchObject({ value: 2.75 });
  });

  it('Frankfurter, World Bank, IMF, Eurostat, UNHCR and USGS', () => {
    expect(parseSource({ type: 'frankfurter', base: 'USD', quote: 'MXN' }, fx('frankfurter.json'), TODAY)).toEqual({ value: 19.9888, date: '2026-12-18', period: 'Dec 18, 2026', previous: { value: 19.2684, period: 'vs Nov 20, 2026' } });
    expect(parseSource({ type: 'worldbank', country: 'BRA', indicator: 'SP.POP.TOTL' }, fx('worldbank-bra.json'), TODAY)).toEqual({ value: 212812405, date: '2025-12-31', period: '2025' });
    expect(parseSource({ type: 'imf', indicator: 'NGDPD', country: 'TUR', year: 2026 }, fx('imf-ngdpd.json'), TODAY)).toMatchObject({ value: 1817.987, period: '2026 projection' });
    expect(parseSource({ type: 'imf', indicator: 'NGDPD', country: 'SAU', year: 2025 }, fx('imf-ngdpd.json'), TODAY).period).toBe('2025');
    expect(parseSource({ type: 'eurostat', dataset: 'prc_hicp_manr', filters: {} }, fx('eurostat.json'), TODAY)).toEqual({ value: 2.1, date: '2026-11-28', period: '2026-11' });
    expect(parseSource({ type: 'unhcr', coo: 'SYR', fields: ['refugees'] }, fx('unhcr-syr.json'), TODAY)).toEqual({ value: 5014619, date: '2026-06-30', period: 'mid-2026', previous: { value: 4865764, period: 'vs end-2025' } });
    expect(parseSource({ type: 'unhcr', coo: 'SYR', fields: ['refugees', 'asylum_seekers'] }, fx('unhcr-syr.json'), TODAY).value).toBe(5014619 + 142409);
    expect(parseSource({ type: 'usgs-count', days: 7, minMagnitude: 4.5 }, fx('usgs-count.txt'), TODAY)).toMatchObject({ value: 113 });
  });

  it('throws a SourceError on an answer without the figure, never returns zero', () => {
    expect(() => parseSource({ type: 'frankfurter', base: 'USD', quote: 'NGN' }, fx('frankfurter.json'), TODAY)).toThrow(SourceError);
    expect(() => parseSource({ type: 'worldbank', country: 'X', indicator: 'Y' }, '[{"page":1},null]', TODAY)).toThrow(SourceError);
    expect(() => parseSource({ type: 'bis-policy-rate', area: 'XX' }, 'FREQ,TIME_PERIOD,OBS_VALUE\nD,2026-12-01,\n', TODAY)).toThrow(SourceError);
    expect(() => parseSource({ type: 'imf', indicator: 'NGDPD', country: 'TUR', year: 2045 }, fx('imf-ngdpd.json'), TODAY)).toThrow(SourceError);
    expect(() => parseSource({ type: 'usgs-count', days: 7, minMagnitude: 4.5 }, '<html>', TODAY)).toThrow(SourceError);
  });

  it('builds keyless URLs', () => {
    const specs: SourceSpec[] = [
      { type: 'bis-policy-rate', area: 'MX' },
      { type: 'unhcr', coo: 'SYR', fields: ['refugees'] },
      { type: 'usgs-count', days: 7, minMagnitude: 4.5 },
    ];
    expect(specs.map((s) => sourceUrl(s, TODAY))).toEqual([
      'https://stats.bis.org/api/v1/data/WS_CBPOL/D.MX/all?lastNObservations=400&format=csv',
      'https://api.unhcr.org/population/v1/population/?limit=20&yearFrom=2023&yearTo=2026&coo=SYR&cf_type=ISO',
      'https://earthquake.usgs.gov/fdsnws/event/1/count?starttime=2026-12-13&endtime=2026-12-20&minmagnitude=4.5',
    ]);
    for (const s of specs) expect(sourceUrl(s, TODAY)).not.toMatch(/key=|token=|api_key/i);
  });

  it('parseCsv handles quotes, doubled quotes and CRLF', () => {
    expect(parseCsv('a,b\r\n"x, ""y""",2\r\n')).toEqual([{ a: 'x, "y"', b: '2' }]);
  });
});

describe('formatting and applying', () => {
  const mapping: Mapping = { tracker: 't', kpi: 'rate', source: { type: 'bis-policy-rate', area: 'US' }, format: { decimals: 2, suffix: '%', halfRange: 0.125 }, publisher: 'Federal Reserve (BIS)' };
  const kpi: KpiItem = {
    id: 'rate', label: 'Fed Funds Rate', value: '3.75–4.00%', color: 'red', source: 'FOMC Sep 16', contested: false,
    delta: '+25 bps', deltaNote: 'long story', trend: 'up', lastUpdated: '2026-09-18T00:00:00Z',
  };

  it('formats figures', () => {
    expect(formatValue(4.125, mapping.format)).toBe('4.00–4.25%');
    expect(formatValue(212812405, { scale: 1e6, decimals: 1, suffix: ' million' })).toBe('212.8 million');
    expect(formatValue(1817.987, { scale: 1000, decimals: 2, prefix: '$', suffix: ' trillion' })).toBe('$1.82 trillion');
    expect(formatValue(5014619, { decimals: 0 })).toBe('5,014,619');
    expect(leadingNumber('~17.00 MXN')).toBe(17);
    expect(leadingNumber('₦1,380/$1')).toBe(1380);
    expect(leadingNumber('n/a')).toBeNull();
  });

  it('a moved figure: new value, source and date, deltaDetail and trend; the old free-text delta goes', () => {
    const u = applyObservation(kpi, { value: 4.125, date: '2026-12-15', period: 'Dec 15, 2026', previous: { value: 3.875, period: 'since Dec 10, 2026' } }, mapping, TODAY);
    expect(u.outcome).toBe('changed');
    expect(u.kpi).toMatchObject({ value: '4.00–4.25%', source: 'Federal Reserve (BIS), Dec 15, 2026', lastUpdated: TODAY, sourceUrl: 'https://data.bis.org/topics/CBPOL/BIS,WS_CBPOL,1.0/D.US', trend: 'up', deltaDetail: { value: 0.25, direction: 'up', period: 'since Dec 10, 2026' } });
    expect(u.kpi.delta).toBeUndefined();
    expect(u.kpi.deltaNote).toBeUndefined();
    expect(u.removed).toEqual(['delta', 'deltaNote']);
    // Label, colour and contested flag are never the feed's to change.
    expect(u.kpi.label).toBe(kpi.label);
    expect(u.kpi.color).toBe(kpi.color);
  });

  it('an unchanged figure is re-verified: only source and date move', () => {
    const u = applyObservation({ ...kpi, value: '4.00–4.25%' }, { value: 4.125, date: '2026-12-15', period: 'Dec 15, 2026', previous: { value: 3.875, period: 'since Dec 10, 2026' } }, mapping, TODAY);
    expect(u.outcome).toBe('verified');
    expect(u.kpi.delta).toBe('+25 bps');
    expect(u.kpi.lastUpdated).toBe(TODAY);
  });

  // brazil/population-2024, 24 Dec 2026: "212.8 million, -3.6 / since 2026-04-25" while the population grew.
  it('the change is the series own, never the difference with what another source had written', () => {
    const people: Mapping = { tracker: 'brazil', kpi: 'population', source: { type: 'worldbank', country: 'BRA', indicator: 'SP.POP.TOTL' }, format: { scale: 1e6, decimals: 1, suffix: ' million' }, publisher: 'World Bank' };
    const card: KpiItem = { ...kpi, value: '216.4 million', deltaDetail: { value: -3.6, direction: 'down', period: 'since 2026-04-25' } };
    const obs = { value: 212812405, date: '2025-12-31', period: '2025' };
    expect(applyObservation(card, { ...obs, previous: { value: 211998573, period: 'vs 2024' } }, people, TODAY).kpi).toMatchObject({ value: '212.8 million', trend: 'up', deltaDetail: { value: 0.81, direction: 'up', period: 'vs 2024' } });
    const alone = applyObservation(card, obs, people, TODAY).kpi;
    expect(alone.deltaDetail).toBeUndefined();
    expect(alone.trend).toBeUndefined();
  });

  it('a policy rate says since when; a price is set against four weeks before', () => {
    const csv = 'TIME_PERIOD,OBS_VALUE\n2026-09-16,2.5\n2026-12-09,2.5\n2026-12-10,2.75\n2026-12-15,2.75\n';
    expect(parseSource({ type: 'bis-policy-rate', area: 'US' }, csv, TODAY).previous).toEqual({ value: 2.5, period: 'since Dec 10, 2026' });
    const oil = 'observation_date,DCOILBRENTEU\n2026-11-20,80\n2026-11-23,81\n2026-12-17,\n2026-12-18,90.39\n';
    expect(parseSource({ type: 'fred', series: 'DCOILBRENTEU' }, oil, TODAY)).toEqual({ value: 90.39, date: '2026-12-18', period: 'Dec 18, 2026', previous: { value: 80, period: 'vs Nov 20, 2026' } });
    const jobs = 'observation_date,UNRATE\n2026-10-01,4.1\n2026-11-01,4.0\n';
    expect(parseSource({ type: 'fred', series: 'UNRATE', monthly: true }, jobs, TODAY)).toMatchObject({ value: 4, period: 'Nov 2026', previous: { value: 4.1, period: 'vs Oct 2026' } });
    const debt = JSON.stringify({ data: [{ record_date: '2026-12-18', tot_pub_debt_out_amt: '40865066749677.99' }] });
    expect(parseSource({ type: 'treasury-debt' }, debt, TODAY)).toMatchObject({ value: 40865066749677.99, period: 'Dec 18, 2026' });
  });

  it('splices only the changed tokens into the file', () => {
    const text = JSON.stringify([kpi, { ...kpi, id: 'other' }], null, 2) + '\n';
    const u = applyObservation(kpi, { value: 4.125, date: '2026-12-15', period: 'Dec 15, 2026', previous: { value: 3.875, period: 'since Dec 10, 2026' } }, mapping, TODAY);
    const out = spliceKpi(text, 'rate', u.kpi as unknown as Record<string, unknown>);
    expect(JSON.parse(out)[0]).toEqual(u.kpi);
    expect(JSON.parse(out)[1]).toEqual({ ...kpi, id: 'other' });
    // The second KPI's bytes are untouched.
    expect(out.slice(out.indexOf('"id": "other"'))).toBe(text.slice(text.indexOf('"id": "other"')));
  });
});

describe('runUpdate', () => {
  const setup = () => {
    const root = mkdtempSync(join(tmpdir(), 'kpi-data-'));
    mkdirSync(join(root, 'trackers/t/data'), { recursive: true });
    const kpis = [
      { id: 'rate', label: 'Banxico Policy Rate', value: '6.50%', color: 'blue', source: 'x', contested: false, lastUpdated: '2026-08-06' },
      { id: 'fixed', label: 'Rate (2022)', value: '1%', color: 'blue', source: 'x', contested: false, static: true },
    ];
    writeFileSync(join(root, 'trackers/t/data/kpis.json'), JSON.stringify(kpis, null, 2) + '\n');
    return root;
  };
  const m = (kpi: string, area = 'MX'): Mapping => ({ tracker: 't', kpi, source: { type: 'bis-policy-rate', area }, format: { decimals: 2, suffix: '%' }, publisher: 'Banco de México (BIS)' });
  const csv = 'FREQ,REF_AREA,TIME_PERIOD,OBS_VALUE\nD,MX,2026-12-15,6.25\n';

  it('writes the mapped KPI, fetches a shared URL once, skips static and missing KPIs', async () => {
    const root = setup();
    const urls: string[] = [];
    const { rows, files } = await runUpdate({ root, mappings: [m('rate'), m('fixed'), m('gone')], today: TODAY, fetcher: async (u) => (urls.push(u), csv) });
    expect(rows.map((r) => [r.key, r.outcome])).toEqual([['t/rate', 'changed'], ['t/fixed', 'skipped'], ['t/gone', 'skipped']]);
    expect(files).toEqual(['trackers/t/data/kpis.json']);
    expect(urls).toHaveLength(1);
    expect(JSON.parse(readFileSync(join(root, 'trackers/t/data/kpis.json'), 'utf8'))[0]).toMatchObject({ value: '6.25%', lastUpdated: TODAY });
  });

  // japan/boj-policy-rate, 2026-12-21: BIS ended on the 15th, the decision was on the 18th.
  it('a series that ends before a recorded decision does not overwrite it', async () => {
    const root = setup();
    mkdirSync(join(root, 'ontology/statements'), { recursive: true });
    const real = resolve(__dirname, '../../ontology/statements');
    const st = { id: 'st-000000000001', subject: 'local:banxico', property: 'policyRate', value: { type: 'quantity', amount: 6, unit: 'percent' }, validFrom: '2026-12-18', sources: [{ url: 'https://www.banxico.org.mx/x', name: 'Banxico', tier: 1, tracker: 't', eventId: 'e' }], recordedAt: '2026-12-18T20:00:00Z', recordedBy: 'nightly' };
    writeFileSync(join(root, 'ontology/statements/2026-12.json'), JSON.stringify({ version: 1, statements: [st] }));
    writeFileSync(join(root, 'ontology/statements/subjects.json'), readFileSync(join(real, 'subjects.json')));
    writeFileSync(join(root, 'ontology/statements/kpi-map.json'), JSON.stringify({ version: 1, kpis: [{ tracker: 't', kpiId: 'rate', subject: 'local:banxico', property: 'policyRate' }] }));
    const path = join(root, 'trackers/t/data/kpis.json');
    const before = readFileSync(path, 'utf8');
    const { rows, files } = await runUpdate({ root, mappings: [m('rate')], today: TODAY, fetcher: async () => csv });
    expect(rows[0]).toMatchObject({ outcome: 'behind', period: 'Dec 15, 2026' });
    expect(files).toEqual([]);
    expect(readFileSync(path, 'utf8')).toBe(before);
    // Once the series reaches the decision it writes again.
    const caughtUp = await runUpdate({ root, mappings: [m('rate')], today: '2026-12-22', fetcher: async () => csv.replace('2026-12-15,6.25', '2026-12-18,6') });
    expect(caughtUp.rows[0]).toMatchObject({ outcome: 'changed', after: '6.00%' });
  });

  it('a failed fetch leaves the KPI as it was; dry run writes nothing', async () => {
    const root = setup();
    const before = readFileSync(join(root, 'trackers/t/data/kpis.json'), 'utf8');
    const failed = await runUpdate({ root, mappings: [m('rate')], today: TODAY, fetcher: async () => { throw new Error('HTTP 503'); } });
    expect(failed.rows[0]).toMatchObject({ outcome: 'failed', reason: 'HTTP 503' });
    const dry = await runUpdate({ root, mappings: [m('rate')], today: TODAY, fetcher: async () => csv, dryRun: true });
    expect(dry.rows[0].outcome).toBe('changed');
    expect(readFileSync(join(root, 'trackers/t/data/kpis.json'), 'utf8')).toBe(before);
  });
});

describe('mappings.json', () => {
  it('maps KPIs that exist, are not static and are not day counters, each once', () => {
    const problems: string[] = [];
    for (const mp of readMappings()) {
      const kpis = JSON.parse(readFileSync(join('trackers', mp.tracker, 'data', 'kpis.json'), 'utf8')) as KpiItem[];
      const k = kpis.find((x) => x.id === mp.kpi);
      if (!k) problems.push(`${mp.tracker}/${mp.kpi}: missing`);
      else if (k.static || k.dayCounter) problems.push(`${mp.tracker}/${mp.kpi}: static or day counter`);
      expect(formatValue(1234.5678, mp.format).length).toBeLessThanOrEqual(80);
    }
    expect(problems).toEqual([]);
  });
});

describe('curves', () => {
  const day = (n: number) => new Date(Date.parse(`${TODAY}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);
  const candles = (first: number) => JSON.stringify(Array.from({ length: 100 }, (_, i) => [Date.parse(`${day(i)}T00:00:00Z`) / 1000, 1, 1, 1, first + i, 1]));
  const btc = readSeriesMappings().find((m) => m.econ === 'bitcoin')!;

  it('coinbase: closes of finished days, the last 90, oldest first', () => {
    const p = parseSeries(btc.source, [candles(100)], TODAY);
    expect([p[0], p.at(-1), p.length]).toEqual([{ date: day(90), value: 190 }, { date: day(1), value: 101 }, 90]);
  });
  it('EIA: a week a row, Monday to Friday, with its gaps, across New Year', () => {
    const cell = (v: string) => `<td class='B3'>${v}</td> `;
    const week = (label: string, v: string[]) => `<tr> <td class='B6'>&nbsp;&nbsp;${label}</td> ${v.map(cell).join('')}</tr>`;
    const html = [week('2025 Dec-29 to Jan- 2', ['63.10', '62.30', '61.35', '', '61.98']), ...['Jan- 5', 'Jan-12', 'Jan-19', 'Jan-26', 'Feb- 2'].map((d) => week(`2026 ${d} to X`, ['60', '61', '62', '63', '64']))].join('');
    const p = parseSeries({ type: 'eia-spot', series: 'RBRTE' }, [html], '2026-02-08');
    expect(p.slice(0, 5)).toEqual([{ date: '2025-12-29', value: 63.1 }, { date: '2025-12-30', value: 62.3 }, { date: '2025-12-31', value: 61.35 }, { date: '2026-01-02', value: 61.98 }, { date: '2026-01-05', value: 60 }]);
  });
  it('Treasury: the ten-year of each day, not its neighbour', () => {
    const xml = Array.from({ length: 25 }, (_, i) => `<m:properties><d:NEW_DATE m:type="Edm.DateTime">${day(i)}T00:00:00</d:NEW_DATE><d:BC_1YEAR m:type="Edm.Double">1</d:BC_1YEAR><d:BC_10YEAR m:type="Edm.Double">5.0${i % 10}</d:BC_10YEAR></m:properties>`).join('');
    expect(parseSeries({ type: 'treasury', field: 'BC_10YEAR' }, [xml], TODAY).at(-1)).toEqual({ date: TODAY, value: 5 });
    expect(seriesUrls({ type: 'treasury', field: 'BC_10YEAR' }, '2027-01-15')).toHaveLength(2);
  });
  it('refuses a source that stopped or gives a handful of days', () => {
    expect(() => parseSeries(btc.source, [candles(1)], '2027-02-20')).toThrow(/ends on|only/);
    expect(() => parseSeries(btc.source, ['<html>'], TODAY)).toThrow('not the expected format');
  });
  it('the change is one the page can say in Spanish, and the curve ends in the card’s figure', () => {
    const jpy = readSeriesMappings().find((m) => m.econ === 'usd-jpy')!;
    const card = seriesCard(jpy, [{ date: day(90), value: 157.6 }, { date: day(31), value: 159 }, { date: day(1), value: 161.8 }, { date: TODAY, value: 161.95 }], TODAY);
    expect(card.value).toBe('¥162.0');
    expect(card.series!.at(-1)!.value).toBe(162);
    expect(figureEs(card.change)).toMatch(/^\+0\.1 % desde \d+ dic, \+1\.9 % en 30 días, \+2\.8 % en 90 días$/);
  });
  it('every mapped card belongs to a topic that exists', () => {
    for (const m of readSeriesMappings()) expect(JSON.parse(readFileSync(`trackers/${m.tracker}/data/econ.json`, 'utf8')).map((r: { id: string }) => r.id), m.econ).toContain(m.econ);
  });
});

it('the Fed range and Bank Rate from their own banks', () => {
  expect(parseSource({ type: 'nyfed-target' }, '{"refRates":[{"effectiveDate":"2026-12-17","targetRateFrom":4.00,"targetRateTo":4.25}]}', TODAY)).toEqual({ value: 4.125, date: '2026-12-17', period: '2026-12-17' });
  expect(parseSource({ type: 'boe-bank-rate' }, 'DATE,IUDBEDR\r\n16 Dec 2026,4\r\n17 Dec 2026,4\r\n', TODAY)).toEqual({ value: 4, date: '2026-12-17', period: '2026-12-17' });
});

it('restore: a feed’s figure goes back, a row of the agent’s own stays', () => {
  const root = mkdtempSync(join(tmpdir(), 'fed-'));
  const put = (f: string, v: unknown) => { mkdirSync(join(root, 'trackers/m/data'), { recursive: true }); writeFileSync(join(root, 'trackers/m/data', f), `${JSON.stringify(v, null, 2)}\n`); };
  const git = (...a: string[]) => execFileSync('git', a, { cwd: root, stdio: 'pipe' });
  put('kpis.json', [{ id: 'fed', value: '4%' }]); put('econ.json', [{ id: 'oil', value: '$93' }]);
  git('init', '-q'); git('add', '-A'); git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'base');
  put('kpis.json', [{ id: 'fed', value: '9%' }, { id: 'own', value: '1' }]);
  const files = restoreFed(root, 'HEAD', [{ tracker: 'm', kpi: 'fed' } as Mapping], [{ tracker: 'm', econ: 'oil' } as SeriesMapping]);
  expect(files).toEqual(['trackers/m/data/kpis.json']);
  expect(JSON.parse(readFileSync(join(root, files[0]), 'utf8'))).toEqual([{ id: 'fed', value: '4%' }, { id: 'own', value: '1' }]);
  rmSync(root, { recursive: true, force: true });
});
