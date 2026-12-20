import { afterEach, describe, expect, it } from 'vitest';
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadStatementIndex } from '../../src/lib/ontology/statements-node';
import { makeRoot } from '../../tests/fixtures/statements-root';
import { resolveSubject, appendStatements, applyKpis, foldInbox, main, parseRate, proposalsOf, trackerEvents, validateProposals } from './statements-write';

const NOW = new Date('2026-12-20T06:00:00Z');
let roots: string[] = [];
const root = (opts?: Parameters<typeof makeRoot>[0]) => {
  const r = makeRoot(opts);
  roots.push(r);
  return r;
};
afterEach(() => {
  for (const r of roots) rmSync(r, { recursive: true, force: true });
  roots = [];
});

const office = { property: 'headOfGovernment', subject: 'Israel', value: 'Gadi Eisenkot', validFrom: '2026-12-10', eventId: 'eisenkot-sworn-in' };
const banxico = { property: 'policyRate', subject: 'Banxico', value: '6.25%', validFrom: '2026-11-05', eventId: 'banxico-cut' };

function validate(r: string, raw: unknown[]) {
  return validateProposals(raw, { idx: loadStatementIndex(r, { fresh: true }), events: trackerEvents(r, 'israel-watch'), tracker: 'israel-watch', pipeline: 'nightly', now: NOW });
}

describe('validateProposals', () => {
  it('keeps an office and a rate its event states, with the event\'s sources and a catalog QID', () => {
    const r = root();
    const res = validate(r, [office, banxico]);
    expect(res.rejected).toEqual([]);
    expect(res.accepted.map((s) => [s.subject, s.property, s.value])).toEqual([
      ['Q801', 'headOfGovernment', { type: 'item', id: 'Q796885', label: 'Gadi Eisenkot' }],
      ['local:banxico', 'policyRate', { type: 'quantity', amount: 6.25, unit: 'percent' }],
    ]);
    expect(res.accepted[0].sources.map((s) => s.url)).toEqual(['https://www.timesofisrael.com/eisenkot-sworn-in/', 'https://www.haaretz.com/eisenkot/']);
    expect(res.accepted[0]).toMatchObject({ recordedBy: 'nightly', recordedAt: '2026-12-20T06:00:00Z' });
  });
  it('rejects what the event does not support, with the reason', () => {
    const r = root();
    const reasons = (p: Record<string, unknown>) => validate(r, [p]).rejected.map((x) => x.reason)[0];
    expect(reasons({ ...banxico, value: '6.00%' })).toMatch(/does not state 6%/);
    expect(reasons({ ...banxico, eventId: 'weak-claim', value: '6.00%' })).toMatch(/sources too weak/);
    expect(reasons({ ...banxico, eventId: 'nope' })).toMatch(/not in israel-watch/);
    expect(reasons({ ...office, value: 'Yair Lapid' })).toMatch(/does not name Yair Lapid/);
    expect(reasons({ ...office, property: 'headOfState' })).toMatch(/does not name the office/);
    expect(reasons({ ...office, subject: 'Quebec' })).toMatch(/unknown subject/);
    expect(reasons({ ...office, validFrom: '2027-01-01' })).toMatch(/future/);
    expect(reasons({ ...office, validFrom: '2024-01-01' })).toMatch(/too far/);
    expect(reasons({ ...office, value: 'eisenkot' })).toMatch(/full name/);
    expect(reasons({ ...office, sourceUrls: ['https://example.com/other'] })).toMatch(/not one of event/);
    expect(reasons({ ...office, property: 'mayor' })).toMatch(/not a proposal/);
  });
  it('rejects an event marked unverified', () => {
    const r = root({
      events: { '2026-12-10': [{ id: 'eisenkot-sworn-in', title: 'Gadi Eisenkot sworn in as prime minister of Israel', detail: '', status: 'unverified', sources: [{ name: 'Reuters', tier: 2, url: 'https://www.reuters.com/a' }] }] },
    });
    expect(validate(r, [office]).rejected[0].reason).toMatch(/unverified/);
  });
  it('parses rates and ranges', () => {
    expect(parseRate('3.75-4.00%')).toEqual({ type: 'quantity', amount: 3.75, upper: 4, unit: 'percent' });
    expect(parseRate('3.75% to 4%')).toEqual({ type: 'quantity', amount: 3.75, upper: 4, unit: 'percent' });
    expect(parseRate('6.25')).toEqual({ type: 'quantity', amount: 6.25, unit: 'percent' });
    expect(parseRate('4-3%')).toBeNull();
    expect(parseRate('about six')).toBeNull();
  });
});

describe('storage', () => {
  it('appends to the month of recordedAt, idempotently, and folds the inbox', () => {
    const r = root();
    const [a, b] = validate(r, [office, banxico]).accepted;
    expect(appendStatements(r, [a])).toHaveLength(1);
    expect(appendStatements(r, [a])).toHaveLength(0);
    expect(appendStatements(r, [b], { inbox: '123-1-israel-watch' })).toHaveLength(1);
    expect(existsSync(join(r, 'ontology/statements/inbox/123-1-israel-watch.json'))).toBe(true);
    // The reducer reads the inbox before it is folded.
    expect(loadStatementIndex(r, { fresh: true }).current('local:banxico', 'policyRate')).not.toBeNull();
    expect(foldInbox(r)).toEqual({ moved: 1, files: ['123-1-israel-watch.json'] });
    expect(readdirSync(join(r, 'ontology/statements/inbox'))).toEqual([]);
    const month = JSON.parse(readFileSync(join(r, 'ontology/statements/2026-12.json'), 'utf8'));
    expect(month.statements.map((s: { id: string }) => s.id)).toEqual([a.id, b.id]);
    expect(() => appendStatements(r, [a], { inbox: '../escape' })).not.toThrow(); // already recorded: nothing to write
    const [c] = validate(r, [{ ...banxico, value: '6.25%', sourceUrls: ['https://www.reuters.com/markets/banxico-cut/'], validFrom: '2026-11-06' }]).accepted;
    expect(() => appendStatements(r, [c], { inbox: '../escape' })).toThrow(/bad inbox name/);
  });
  it('proposalsOf reads the `statements` array of a report and nothing else', () => {
    expect(proposalsOf('{"eventIds":[],"statements":[{"a":1}]}')).toEqual([{ a: 1 }]);
    expect(proposalsOf('{"eventIds":[]}')).toEqual([]);
    expect(proposalsOf('not json')).toEqual([]);
  });
});

describe('applyKpis', () => {
  it('writes the statement into the mapped KPI, keeping the file\'s layout and escapes', () => {
    const r = root();
    appendStatements(r, validate(r, [banxico]).accepted);
    const changes = applyKpis(r);
    expect(changes).toEqual([{ tracker: 'israel-watch', kpiId: 'banxico-rate', action: 'updated', before: '6.50%', after: '6.25%', asOf: '2026-11-05' }]);
    const text = readFileSync(join(r, 'trackers/israel-watch/data/kpis.json'), 'utf8');
    const k = JSON.parse(text)[0];
    expect(k).toMatchObject({ value: '6.25%', source: 'Reuters, Nov 5, 2026', lastUpdated: '2026-11-05T00:00:00Z', trend: 'down', deltaDetail: { value: -0.25, direction: 'down', period: 'since Aug 6, 2026' } });
    expect(k.delta).toBe('−25 bp (Nov 5, 2026)');
    // The untouched KPI keeps its one-line layout; the file stays ASCII with \u escapes.
    expect(text).toContain('{"id": "other", "label": "Other"');
    expect(text).not.toMatch(/[^\x00-\x7f]/);
    // Idempotent.
    expect(applyKpis(r)).toEqual([]);
  });
  it('leaves a KPI newer than the statement alone and reports the conflict', () => {
    const r = root({ kpis: [{ id: 'banxico-rate', label: 'Banxico Policy Rate', value: '6.00%', color: 'blue', source: 's', contested: false, lastUpdated: '2026-12-01T00:00:00Z' }] });
    appendStatements(r, validate(r, [banxico]).accepted);
    expect(applyKpis(r)).toMatchObject([{ action: 'conflict', before: '6.00%' }]);
    expect(JSON.parse(readFileSync(join(r, 'trackers/israel-watch/data/kpis.json'), 'utf8'))[0].value).toBe('6.00%');
  });
});

describe('CLI', () => {
  it('ingest reads --from reports and writes an inbox file', () => {
    const r = root();
    const report = join(r, 'report.json');
    writeFileSync(report, JSON.stringify({ eventIds: [], statements: [office, { ...office, value: 'Yair Lapid' }] }));
    const log: string[] = [];
    const orig = console.log;
    console.log = (...a: unknown[]) => log.push(a.join(' '));
    try {
      expect(main(['ingest', '--pipeline', 'hourly-scan', '--tracker', 'israel-watch', '--from', report, '--inbox', 'run-1-israel-watch'], r, NOW)).toBe(0);
    } finally {
      console.log = orig;
    }
    expect(log.join('\n')).toMatch(/2 proposed, 1 valid, 1 new/);
    expect(log.join('\n')).toMatch(/rejected .*does not name Yair Lapid/);
    expect(JSON.parse(readFileSync(join(r, 'ontology/statements/inbox/run-1-israel-watch.json'), 'utf8')).statements).toHaveLength(1);
    expect(main(['ingest', '--pipeline', 'bogus', '--tracker', 'israel-watch'], r, NOW)).toBe(2);
  });
});

describe('resolveSubject on the real subjects registry', () => {
  const idx = loadStatementIndex(process.cwd(), { fresh: true });
  it.each([
    // The three the nightly of 2026-12-20 proposed; two were refused as unknown.
    ['Central Bank of the Republic of Türkiye', 'local:central-bank-of-turkey'],
    ['Bank Indonesia', 'local:bank-indonesia'],
    ['Banco de México', 'local:banxico'],
    ["Türkiye's central bank", 'local:central-bank-of-turkey'],
    ['Central Bank of Indonesia', 'local:bank-indonesia'],
    ['Central Bank of South Korea', 'local:bank-of-korea'],
    ['PBOC', 'local:peoples-bank-of-china'],
  ])('%s → %s', (name, id) => {
    expect(resolveSubject(idx, 'policyRate', name)?.id).toBe(id);
  });
  it('names no bank for a country without one in the registry, or for a word that is no country', () => {
    expect(resolveSubject(idx, 'policyRate', 'Central Bank of Peru Holdings Ltd')).toBeNull();
    expect(resolveSubject(idx, 'policyRate', 'Central Bank')).toBeNull();
  });
});
