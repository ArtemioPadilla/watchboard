import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkAll, currentOffices, heroStatus, latestMentionedDate, politicalFlags, surname } from '../scripts/check-hero-freshness';

const today = '2026-12-19';

describe('latestMentionedDate', () => {
  it('reads "Sep 7", "7 September 2026" and ISO dates, never after today', () => {
    expect(latestMentionedDate('Overnight into September 7, 2026, settlers raided Hajja', today)).toBe('2026-09-07');
    expect(latestMentionedDate('On 2 December the court ruled; by Dec 10 it had', today)).toBe('2026-12-10');
    expect(latestMentionedDate('Talks resume Dec 28', today)).toBe('2025-12-28');
    expect(latestMentionedDate('No date here', today)).toBeNull();
  });
});

describe('heroStatus', () => {
  it('flags a subtitle months behind the newest event even when the headline is recent (israel-palestine, 2026-12-19)', () => {
    const meta = {
      heroHeadline: "Eisenkot Sworn In as Israel's Prime Minister",
      heroSubtitle: 'Overnight into September 7, 2026, roughly nine armed settlers raided Hajja village.',
      provenance: { generatedAt: '2026-12-10T22:35:40Z' },
    };
    const s = heroStatus('israel-palestine', meta, '2026-12-19', today);
    expect(s).toMatchObject({ heroLagDays: 9, subtitleLagDays: 103, stale: true, undated: false });
    expect(s.reasons).toHaveLength(2);
  });
  it('is fresh within the lag, and undated without provenance or a dated subtitle', () => {
    expect(heroStatus('t', { heroSubtitle: 'As of Dec 16', provenance: { generatedAt: '2026-12-16' } }, '2026-12-19', today).stale).toBe(false);
    expect(heroStatus('t', { heroSubtitle: 'No dates' }, '2026-10-19', today)).toMatchObject({ stale: false, undated: true });
    // Undated above this month's news is behind too (Pakistan opened with a bombing of May).
    expect(heroStatus('t', { heroSubtitle: 'No dates' }, '2026-12-19', today)).toMatchObject({ stale: true, undated: true });
  });
});

describe('political entries', () => {
  const netanyahu = {
    id: 'netanyahu',
    name: 'Benjamin Netanyahu',
    role: "Sep 24, 2026: addressed the UN. Prime Minister of Israel (2022–present; also 1996–99, 2009–21); ICC arrest warrant active.",
    lastUpdated: '2026-11-01',
  };
  it('reads the offices a role holds now', () => {
    expect(currentOffices(netanyahu.role)).toEqual([{ office: 'prime minister', country: 'israel' }]);
    expect(currentOffices('Former Prime Minister of Israel (2009–2021)')).toEqual([]);
    expect(surname('Benjamin Netanyahu')).toBe('netanyahu');
  });
  it('flags an incumbent an event says was replaced or ousted', () => {
    const successor = [{ date: '2026-12-10', id: 'e1', title: "Eisenkot Sworn In as Israel's Prime Minister After Winning Confidence Vote, Ending Netanyahu's Tenure" }];
    expect(politicalFlags('israel-palestine', [netanyahu], successor)).toMatchObject([{ entryId: 'netanyahu', rule: 'ousted', office: 'prime minister' }]);
    const other = [{ date: '2026-12-10', id: 'e2', title: 'Eisenkot sworn in as prime minister of Israel' }];
    expect(politicalFlags('israel-palestine', [netanyahu], other)).toMatchObject([{ rule: 'successor' }]);
  });
  it('ignores another country\'s office, a deputy, the incumbent re-sworn, and events before the entry was updated', () => {
    const quiet = [
      { date: '2026-12-10', id: 'a', title: "Takaichi sworn in as Japan's prime minister" },
      { date: '2026-12-10', id: 'b', title: 'Smotrich named deputy prime minister' },
      { date: '2026-12-10', id: 'c', title: 'Netanyahu sworn in as prime minister for a seventh term' },
    ];
    expect(politicalFlags('israel-palestine', [netanyahu], quiet)).toEqual([]);
    const old = [{ date: '2026-10-01', id: 'd', title: 'Netanyahu resigns' }];
    expect(politicalFlags('israel-palestine', [netanyahu], old)).toEqual([]);
  });
});

describe('checkAll', () => {
  let dir: string;
  const tracker = (slug: string, temporal: string, meta: object, partitions: Record<string, unknown[]>, political: unknown[] = []) => {
    const d = join(dir, 'trackers', slug, 'data', 'events');
    mkdirSync(d, { recursive: true });
    writeFileSync(join(dir, 'trackers', slug, 'tracker.json'), JSON.stringify({ status: 'active', temporal }));
    writeFileSync(join(dir, 'trackers', slug, 'data', 'meta.json'), JSON.stringify(meta));
    writeFileSync(join(dir, 'trackers', slug, 'data', 'political.json'), JSON.stringify(political));
    for (const [date, evs] of Object.entries(partitions)) writeFileSync(join(d, `${date}.json`), JSON.stringify(evs));
  };
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'hero-fresh-'));
    tracker('stale-one', 'live', { heroSubtitle: 'Aug 5', provenance: { generatedAt: '2026-10-13' } }, { '2026-12-17': [{ id: 'x', title: 'news' }] });
    tracker('less-stale', 'live', { heroSubtitle: 'Dec 1', provenance: { generatedAt: '2026-12-01' } }, { '2026-12-18': [{ id: 'y', title: 'news' }] });
    tracker('fresh', 'live', { heroSubtitle: 'Dec 18', provenance: { generatedAt: '2026-12-18' } }, { '2026-12-18': [] });
    // A country tracker (historical) with 2026 events: japan's hero was 63 days behind (round-2 audit).
    tracker('country', 'historical', { heroSubtitle: 'Oct 10', provenance: { generatedAt: '2026-10-10' } }, { '1945-08-06': [], '2026-12-12': [{ id: 'z', title: 'news' }] });
    tracker('country-fresh', 'historical', { heroSubtitle: 'Dec 12', provenance: { generatedAt: '2026-12-13' } }, { '2026-12-12': [] });
    // A closed arc: newest event long ago, never checked.
    tracker('closed-war', 'historical', { heroSubtitle: 'May 8, 1945' }, { '1945-05-08': [] });
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('lists stale trackers, live and historical ones with recent events, most behind first', () => {
    const r = checkAll({ root: dir, now: new Date('2026-12-19T12:00:00Z') });
    expect(r.trackersChecked).toBe(5);
    expect(r.stale).toEqual(['stale-one', 'country', 'less-stale']);
    expect(r.staleCount).toBe(3);
    expect(r.trackers.map((t) => t.slug)).not.toContain('closed-war');
  });

  it('a headline count that a later KPI contradicts makes the hero stale (ebola 12,484 vs 13,210)', () => {
    tracker('outbreak', 'live', { heroHeadline: 'Ebola Toll Reaches 12,484 Confirmed Cases', heroSubtitle: 'Dec 18', provenance: { generatedAt: '2026-12-18' } }, { '2026-12-18': [] });
    writeFileSync(join(dir, 'trackers', 'outbreak', 'data', 'kpis.json'), JSON.stringify([{ id: 'cases', label: 'Confirmed Cases', value: '13,210', lastUpdated: '2026-12-19' }]));
    const r = checkAll({ root: dir, now: new Date('2026-12-19T12:00:00Z') });
    const st = r.trackers.find((t) => t.slug === 'outbreak')!;
    expect(st.stale).toBe(true);
    expect(st.reasons).toEqual(['headline says 12,484 Confirmed Cases; KPI "Confirmed Cases" (2026-12-19) says 13,210']);
    expect(r.stale).toContain('outbreak');
  });

  it('skips inactive trackers whatever their events', () => {
    writeFileSync(join(dir, 'trackers', 'country', 'tracker.json'), JSON.stringify({ status: 'archived', temporal: 'historical' }));
    expect(checkAll({ root: dir, now: new Date('2026-12-19T12:00:00Z') }).stale).toEqual(['stale-one', 'less-stale']);
  });
});

describe('update-data.yml hero wiring', () => {
  const src = readFileSync(join(__dirname, '..', '.github/workflows/update-data.yml'), 'utf8');
  const step = (name: string) => src.split(/\n\s+- name: /).find((x) => x.startsWith(`${name}\n`)) ?? '';

  it('gives the HERO IS BEHIND line to any tracker on the list, historical ones included', () => {
    const s = step('Build hero context for prompt');
    expect(s).toContain('grep -qxF "$SLUG" /tmp/hero/hero-stale.txt');
    expect(s).not.toMatch(/temporal/);
  });

  it('the META rule lets the HERO line ask for a rewrite with no new event', () => {
    expect(src).toMatch(/Rewrite heroHeadline\/heroSubtitle only if a new event this run changes the\s+story or the HERO line above says the hero is behind/);
  });
});

describe('rule-based political flags: round-3 false positives', () => {
  it('a new vice president is not a successor to the president (indonesia, 2026-12-11)', () => {
    const prabowo = { id: 'prabowo_subianto', name: 'Prabowo Subianto', role: '8th President of Indonesia (2024–present)', lastUpdated: '2026-04-25' };
    const ev = [{ date: '2026-12-11', id: 'v', title: "Indonesia's parliament picks Prabowo ally Amran as new vice president" }];
    expect(politicalFlags('indonesia', [prabowo], ev)).toEqual([]);
  });
  it('rejecting resignation calls is not an ouster (south-africa, 2026-12-09)', () => {
    const ramaphosa = { id: 'cyril-ramaphosa', name: 'Cyril Ramaphosa', role: 'President of South Africa (2018–present)', lastUpdated: '2026-04-25' };
    const ev = [{ date: '2026-12-09', id: 'r', title: 'Ramaphosa Rejects Resignation Calls, Defends GNU Record in National Assembly' }];
    expect(politicalFlags('south-africa', [ramaphosa], ev)).toEqual([]);
    expect(politicalFlags('south-africa', [ramaphosa], [{ date: '2026-12-09', id: 'x', title: 'Ramaphosa resigns as president' }])).toMatchObject([{ rule: 'ousted' }]);
  });
});

describe('political flags from dated statements', () => {
  it('flags the entries a statement contradicts, keeps the holder, and replaces the rule flag of the same entry', async () => {
    const { makeRoot } = await import('./fixtures/statements-root');
    const { appendStatements, trackerEvents, validateProposals } = await import('../scripts/ontology/statements-write');
    const { loadStatementIndex } = await import('../src/lib/ontology/statements-node');
    const r = makeRoot();
    try {
      const res = validateProposals([{ property: 'headOfGovernment', subject: 'Israel', value: 'Gadi Eisenkot', validFrom: '2026-12-10', eventId: 'eisenkot-sworn-in' }], {
        idx: loadStatementIndex(r, { fresh: true }),
        events: trackerEvents(r, 'israel-watch'),
        tracker: 'israel-watch',
        pipeline: 'seed',
        now: new Date('2026-12-20T00:00:00Z'),
      });
      appendStatements(r, res.accepted);
      const report = checkAll({ root: r, now: new Date('2026-12-20T12:00:00Z') });
      expect(report.political.map((p) => [p.entryId, p.rule])).toEqual([['netanyahu', 'statement']]);
      expect(report.political[0].statement).toMatchObject({ subject: 'Q801', holder: 'Gadi Eisenkot', validFrom: '2026-12-10' });
    } finally {
      rmSync(r, { recursive: true, force: true });
    }
  });
});
