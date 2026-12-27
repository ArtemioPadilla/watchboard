import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkAll, checkHero, checkKpi, figures, heroContradictions, kpiFigures, labelNames, loadContradictions, periodTokens } from '../scripts/check-kpi-contradictions';

const banxico = { id: 'banxico-rate', label: 'Banxico Policy Rate', value: '6.50%', lastUpdated: '2026-08-06T00:00:00Z' };
const cut = { id: 'banxico-cut', title: 'Banxico unexpectedly cuts policy rate 25bp to 6.25% on a split 3-2 vote', detail: 'The bank raised its Q4 headline inflation forecast to 3.7%.' };

describe('figures', () => {
  it('reads percent ranges, money with scale, and counts with their noun', () => {
    // "rose to X" is a level; "rose X" / "rose by X" is a change.
    expect(figures('the target range rose to 4.00–4.25%')[0]).toMatchObject({ kind: 'percent', lo: 4, hi: 4.25 });
    expect(figures('the index rose 4.25%')).toEqual([]);
    expect(figures('valued at $1.1B')[0]).toMatchObject({ kind: 'money', lo: 1.1e9 });
    expect(figures('the toll passes 13,037 confirmed cases')[0]).toMatchObject({ kind: 'count', lo: 13037, noun: 'cases' });
  });
  it('drops changes, odds and forecasts', () => {
    expect(figures('Oil heads for roughly 20% November drop')).toEqual([]);
    expect(figures('Shares fell as much as 2.1% and 6.6%')).toEqual([]);
    expect(figures('Brent closes $2.03 higher')).toEqual([]);
    expect(figures('CME FedWatch priced about 95% odds of a hike')).toEqual([]);
    expect(figures('raised its Q4 inflation forecast to 3.7%')).toEqual([]);
  });
});

describe('kpiFigures', () => {
  it('compares the kind of the figure the value opens with', () => {
    expect(kpiFigures('Banxico Policy Rate', '6.50%')).toMatchObject({ kind: 'percent' });
    expect(kpiFigures('Confirmed Cases (2026)', '13,210 DRC + 20 Uganda')).toMatchObject({ kind: 'count', figures: [{ lo: 13210, noun: 'cases' }] });
    expect(kpiFigures('All Ebola Outbreaks Since 1976', '35+ outbreaks / ~37,000 cases')).toBeNull();
    expect(kpiFigures('Jurisdictions with 2026 cases', '47')).toBeNull();
  });
});

describe('labels', () => {
  it('names and periods a sentence must repeat', () => {
    expect(labelNames('European NATO Allies vs US — Defense Spending')).toEqual(['nato']);
    expect(labelNames('Moscow-area gasoline station availability')).toEqual(['moscow']);
    expect(periodTokens('US GDP Q4 2025', 2026)).toEqual(['2025', 'q4']);
    expect(periodTokens('Killed (Jan–Oct 2026, OHCHR)', 2026)).toEqual(['jan-oct']);
    expect(periodTokens('Israelis Killed (Oct 7 Attack)', 2026)).toEqual(['oct 7']);
  });
});

describe('checkKpi', () => {
  it('flags the KPI a newer event of the tracker contradicts, with the event as evidence (Banxico, 2026-12-19 audit)', () => {
    const c = checkKpi('sheinbaum-presidency', banxico, [{ date: '2026-11-05', ev: cut }])!;
    expect(c).toMatchObject({ kpiId: 'banxico-rate', kind: 'percent', kpiFigures: ['6.50%'], eventFigures: ['6.25%'], event: { id: 'banxico-cut', date: '2026-11-05' } });
  });
  it('is quiet when the newest word agrees, or the event predates the KPI', () => {
    const agree = { id: 'hold', title: 'Banxico holds its policy rate at 6.50%', detail: '' };
    expect(checkKpi('t', banxico, [{ date: '2026-12-01', ev: agree }, { date: '2026-11-05', ev: cut }])).toBeNull();
    expect(checkKpi('t', { ...banxico, lastUpdated: '2026-11-06' }, [{ date: '2026-11-05', ev: cut }])).toBeNull();
  });
  it('a share-price drop is not a market-share reading', () => {
    const kpi = { id: 'share', label: 'China High-End AI Chip Domestic Market Share (2026E)', value: '~90%', lastUpdated: '2026-08-31' };
    const ev = { id: 'japan-chip', title: 'Japan chip-equipment stocks fall on worries over US export curbs on China', detail: 'Shares of Tokyo Electron and Kokusai Electric, chip equipment makers with high exposure to China, fell as much as 2.1% and 6.6% respectively.' };
    expect(checkKpi('china-tech-revolution', kpi, [{ date: '2026-12-21', ev }])).toBeNull();
  });
  it('does not read another subject in the same sentence: Albania\'s spending is not Germany\'s', () => {
    const kpi = { id: 'de', label: 'Germany Defense Spending (% GDP)', value: '2.0%', lastUpdated: '2026-03-20' };
    const ev = { id: 'x', title: "Allies reportedly object to Albania's defence spending (~2.15% of GDP)", detail: '' };
    expect(checkKpi('nato-us-tensions', kpi, [{ date: '2026-11-16', ev }])).toBeNull();
  });
  it('counts need a running total, not one incident', () => {
    const kpi = { id: 'cases', label: '2026 National Cases', value: '6,943', lastUpdated: '2026-12-06' };
    const total = { id: 'a', title: 'CDC update', detail: 'The count moved from 13 to 17 deaths on Dec 11, with more than 7,800 confirmed cases in the current epidemic.' };
    const incident = { id: 'b', title: 'Outbreak', detail: 'At least 40 cases were reported in a single school between Dec 2 and 10.' };
    expect(checkKpi('m', kpi, [{ date: '2026-12-11', ev: total }], { uniqueCount: true })).toMatchObject({ eventFigures: ['7,800 confirmed cases'] });
    expect(checkKpi('m', kpi, [{ date: '2026-12-11', ev: incident }], { uniqueCount: true })).toBeNull();
  });
});

describe('checkAll + loadContradictions', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'kpi-contra-'));
    const t = join(dir, 'trackers', 'sheinbaum-presidency');
    mkdirSync(join(t, 'data', 'events'), { recursive: true });
    writeFileSync(join(t, 'tracker.json'), JSON.stringify({ status: 'active', temporal: 'live' }));
    writeFileSync(join(t, 'data', 'kpis.json'), JSON.stringify([banxico, { id: 'days', label: 'Day', value: '700', dayCounter: { from: 'startDate' } }]));
    writeFileSync(join(t, 'data', 'events', '2026-11-05.json'), JSON.stringify([cut]));
    const old = join(dir, 'trackers', 'old');
    mkdirSync(join(old, 'data'), { recursive: true });
    writeFileSync(join(old, 'tracker.json'), JSON.stringify({ status: 'active', temporal: 'historical' }));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('checks live trackers only and the reader map lists the contradicted KPI', () => {
    const r = checkAll({ root: dir, now: new Date('2026-12-19T12:00:00Z'), days: 45 });
    expect(r).toMatchObject({ trackersChecked: 1, kpisChecked: 1, count: 1 });
    expect(checkAll({ root: dir, now: new Date('2026-12-19T12:00:00Z'), days: 14 }).count).toBe(0);
    const out = join(dir, 'kc.json');
    writeFileSync(out, JSON.stringify(r));
    expect(loadContradictions(out)).toEqual(new Map([['sheinbaum-presidency', new Set(['banxico-rate'])]]));
    expect(loadContradictions(join(dir, 'missing.json')).size).toBe(0);
  });
});

describe('hero against KPI (round-2 audit: ebola 12,484 vs 13,210)', () => {
  const cases = { id: 'kpi-total-cases-2026', label: 'Confirmed Cases (2026 DRC + Uganda + France)', value: '13,210 DRC + 20 Uganda + 1 France (Africa CDC, 12 Dec)', lastUpdated: '2026-12-18' };
  const deaths = { id: 'kpi-deaths-2026', label: 'Deaths (2026 Outbreak)', value: '6,598 deaths in DRC (Africa CDC, 12 Dec) + 2 Uganda', lastUpdated: '2026-12-18' };
  const cfr = { id: 'cfr', label: 'Case Fatality Rate', value: '~49.9%', lastUpdated: '2026-12-18' };
  const meta = {
    heroHeadline: 'Ebola Toll in DRC Reaches 12,484 Confirmed Cases and 6,162 Deaths as Outbreak Remains Uncontained',
    heroSubtitle: 'ECDC data through 1 December show 12,484 confirmed cases; the fatality rate is 41%.',
    provenance: { generatedAt: '2026-12-08T03:26:48.000Z' },
  };

  it('flags the headline counts a later KPI contradicts, and says which side is newer', () => {
    const hs = heroContradictions('ebola-outbreak', [cases, deaths, cfr], meta, 2026);
    expect(hs.map((h) => [h.kpiId, h.eventFigures, h.newer])).toEqual([
      ['kpi-total-cases-2026', ['12,484 Confirmed Cases'], 'kpi'],
      ['kpi-deaths-2026', ['6,162 Deaths'], 'kpi'],
    ]);
    // A hero written after the KPI: the KPI is the one behind.
    expect(heroContradictions('e', [cases], { ...meta, provenance: { generatedAt: '2026-12-19T00:00:00Z' } }, 2026)[0].newer).toBe('hero');
  });

  it('agrees when the figures match, and reads neither the subtitle nor percentages', () => {
    expect(checkHero('e', { ...cases, value: '12,484 DRC' }, meta, { uniqueCount: true, year: 2026 })).toBeNull();
    expect(checkHero('e', cfr, meta, { uniqueCount: true, year: 2026 })).toBeNull();
    // A side figure in the subtitle ("1,344 killed since the ceasefire") is not the running total.
    const gaza = { id: 'gaza-total-deaths', label: 'Gaza Deaths', value: '74,893 killed', lastUpdated: '2026-12-17' };
    expect(checkHero('israel-palestine', gaza, { heroHeadline: 'Eisenkot Sworn In as Prime Minister', heroSubtitle: 'The toll now exceeds 73,474, with 1,344 killed since the ceasefire.' }, { uniqueCount: true, year: 2026 })).toBeNull();
  });

  it('a newer hero puts the KPI in the rotation\'s contradicted map; an older one does not', () => {
    const dir = mkdtempSync(join(tmpdir(), 'kpi-hero-'));
    const out = join(dir, 'kc.json');
    const base = { tracker: 'e', kpiId: 'k', label: '', value: '', kpiLastUpdated: null, kind: 'count', kpiFigures: [], eventFigures: [], event: { id: 'meta.hero', date: '', title: '' }, sentence: '', heroGeneratedAt: null };
    writeFileSync(out, JSON.stringify({ contradictions: [], hero: [{ ...base, kpiId: 'behind', newer: 'hero' }, { ...base, kpiId: 'fresh', newer: 'kpi' }] }));
    expect(loadContradictions(out)).toEqual(new Map([['e', new Set(['behind'])]]));
    rmSync(dir, { recursive: true, force: true });
  });
});

describe('KPIs against dated statements', () => {
  it('lists a mapped KPI that disagrees with its statement, with the newer side', async () => {
    const { makeRoot } = await import('./fixtures/statements-root');
    const { appendStatements, trackerEvents, validateProposals } = await import('../scripts/ontology/statements-write');
    const { loadStatementIndex } = await import('../src/lib/ontology/statements-node');
    const { statementKpiFlags } = await import('../scripts/check-kpi-contradictions');
    const r = makeRoot();
    try {
      expect(statementKpiFlags(r)).toEqual([]);
      const res = validateProposals([{ property: 'policyRate', subject: 'Banxico', value: '6.25%', validFrom: '2026-11-05', eventId: 'banxico-cut' }], {
        idx: loadStatementIndex(r, { fresh: true }),
        events: trackerEvents(r, 'israel-watch'),
        tracker: 'israel-watch',
        pipeline: 'seed',
        now: new Date('2026-12-20T00:00:00Z'),
      });
      appendStatements(r, res.accepted);
      expect(statementKpiFlags(r)).toMatchObject([{ tracker: 'israel-watch', kpiId: 'banxico-rate', value: '6.50%', newer: 'statement', statement: { value: '6.25%', asOf: '2026-11-05' } }]);
    } finally {
      rmSync(r, { recursive: true, force: true });
    }
  });
});
