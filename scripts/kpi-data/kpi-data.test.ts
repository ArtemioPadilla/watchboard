import { describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { applyObservation, formatValue, leadingNumber, spliceKpi, type Mapping } from './apply';
import { parseCsv, parseSource, sourceUrl, SourceError, type SourceSpec } from './sources';
import { readMappings, runUpdate } from './cli';
import type { KpiItem } from '../../src/lib/schemas';

const fx = (name: string) => readFileSync(join(import.meta.dirname, 'fixtures', name), 'utf8');
const TODAY = '2026-12-20';

describe('sources (fixtures recorded 2026-12-20)', () => {
  it('BIS: the policy rate and its date, through a CSV with quoted commas', () => {
    expect(parseSource({ type: 'bis-policy-rate', area: 'JP' }, fx('bis-jp.csv'), TODAY)).toEqual({ value: 1.25, date: '2026-12-15', period: '2026-12-15' });
  });

  it('ECB: never a change dated after today (2.75 % takes effect on 23 Dec)', () => {
    expect(parseSource({ type: 'ecb', flow: 'FM', key: 'B.U2.EUR.4F.KR.DFR.LEV' }, fx('ecb-dfr.csv'), TODAY)).toMatchObject({ value: 2.5, date: '2026-09-16' });
    expect(parseSource({ type: 'ecb', flow: 'FM', key: 'x' }, fx('ecb-dfr.csv'), '2026-12-23')).toMatchObject({ value: 2.75 });
  });

  it('Frankfurter, World Bank, IMF, Eurostat, UNHCR and USGS', () => {
    expect(parseSource({ type: 'frankfurter', base: 'USD', quote: 'MXN' }, fx('frankfurter.json'), TODAY)).toEqual({ value: 19.9888, date: '2026-12-18', period: '2026-12-18' });
    expect(parseSource({ type: 'worldbank', country: 'BRA', indicator: 'SP.POP.TOTL' }, fx('worldbank-bra.json'), TODAY)).toEqual({ value: 212812405, date: '2025-12-31', period: '2025' });
    expect(parseSource({ type: 'imf', indicator: 'NGDPD', country: 'TUR', year: 2026 }, fx('imf-ngdpd.json'), TODAY)).toMatchObject({ value: 1817.987, period: '2026 projection' });
    expect(parseSource({ type: 'imf', indicator: 'NGDPD', country: 'SAU', year: 2025 }, fx('imf-ngdpd.json'), TODAY).period).toBe('2025');
    expect(parseSource({ type: 'eurostat', dataset: 'prc_hicp_manr', filters: {} }, fx('eurostat.json'), TODAY)).toEqual({ value: 2.1, date: '2026-11-28', period: '2026-11' });
    expect(parseSource({ type: 'unhcr', coo: 'SYR', fields: ['refugees'] }, fx('unhcr-syr.json'), TODAY)).toEqual({ value: 5014619, date: '2026-06-30', period: 'mid-2026' });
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
      'https://stats.bis.org/api/v1/data/WS_CBPOL/D.MX/all?lastNObservations=3&format=csv',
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
    const u = applyObservation(kpi, { value: 4.125, date: '2026-12-15', period: '2026-12-15' }, mapping, TODAY);
    expect(u.outcome).toBe('changed');
    expect(u.kpi).toMatchObject({ value: '4.00–4.25%', source: 'Federal Reserve (BIS), 2026-12-15', lastUpdated: TODAY, sourceUrl: 'https://data.bis.org/topics/CBPOL/BIS,WS_CBPOL,1.0/D.US', trend: 'up', deltaDetail: { value: 0.25, direction: 'up', period: 'since 2026-09-18' } });
    expect(u.kpi.delta).toBeUndefined();
    expect(u.kpi.deltaNote).toBeUndefined();
    expect(u.removed).toEqual(['delta', 'deltaNote']);
    // Label, colour and contested flag are never the feed's to change.
    expect(u.kpi.label).toBe(kpi.label);
    expect(u.kpi.color).toBe(kpi.color);
  });

  it('an unchanged figure is re-verified: only source and date move', () => {
    const u = applyObservation({ ...kpi, value: '4.00–4.25%' }, { value: 4.125, date: '2026-12-15', period: '2026-12-15' }, mapping, TODAY);
    expect(u.outcome).toBe('verified');
    expect(u.kpi.delta).toBe('+25 bps');
    expect(u.kpi.lastUpdated).toBe(TODAY);
  });

  it('splices only the changed tokens into the file', () => {
    const text = JSON.stringify([kpi, { ...kpi, id: 'other' }], null, 2) + '\n';
    const u = applyObservation(kpi, { value: 4.125, date: '2026-12-15', period: '2026-12-15' }, mapping, TODAY);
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
    expect(rows[0]).toMatchObject({ outcome: 'behind', period: '2026-12-15' });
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
