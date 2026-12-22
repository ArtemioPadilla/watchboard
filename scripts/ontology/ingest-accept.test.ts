import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import type { Happening } from '../../src/lib/ontology/schemas';
import { decideLinks, runAccept, setHappeningFields, type Proposal } from './ingest-accept';
import { acceptedLinks, acceptedPairKeys, loadIngestAudits } from './ingest-audit';
import { candidatePairs, cluster, decidedPairs, happeningId, type HpEvent } from './lib/happenings';

// The NPR article of plan §2, behind events of two trackers whose titles do
// not agree enough for ON-06 on their own (a single-signal pair).
const NPR = 'https://www.npr.org/2026/05/02/iran-14-point-proposal-pakistan-us';
const OTHER = 'https://apnews.com/article/iran-economy-rial-0123456789';
const ev = (tracker: string, id: string, date: string, title: string, urls: string[], extra: Partial<HpEvent> = {}): HpEvent => ({
  tracker, id, date, title, sources: urls.map((url) => ({ url, tier: 2 })), ...extra,
});
const iran = ev('iran', 'proposal', '2026-05-02', 'Iran Submits 14-Point Peace Proposal to US via Pakistan', [NPR]);
const recession = ev('global-recession-risk', 'oil-dips', '2026-05-02', 'Oil Dips as Tehran Sends Counter-Offer', [NPR]);
const proposal = (e: HpEvent, proposed: string, over: Partial<Proposal> = {}): Proposal => ({
  key: `${e.tracker}/${e.id}`, tracker: e.tracker, id: e.id, date: e.date, title: e.title, proposed, file: `trackers/${e.tracker}/data/events/${e.date}.json`, ...over,
});

describe('decideLinks', () => {
  it('accepts the id the context gave a neighbour event when the two cite the same article', () => {
    const id = happeningId('2026-05-02', 'iran/proposal');
    const mine = { ...recession, happening: id };
    const [d] = decideLinks([proposal(mine, id)], { events: [iran, mine], happenings: [] });
    expect(d).toMatchObject({ outcome: 'accepted', rule: 'candidate-pair', target: 'context-id', with: ['iran/proposal'], articles: ['npr.org/2026/05/02/iran-14-point-proposal-pakistan-us'] });
  });

  it('rejects a link without a shared article, an unknown or malformed id, and a second event of one tracker', () => {
    const id = happeningId('2026-05-02', 'iran/proposal');
    const noArticle = { ...recession, sources: [{ url: OTHER, tier: 2 }], happening: id };
    expect(decideLinks([proposal(noArticle, id)], { events: [iran, noArticle], happenings: [] })[0]).toMatchObject({ outcome: 'rejected', rule: 'no-shared-article' });
    expect(decideLinks([proposal(recession, 'hp_20260502_ffffff')], { events: [iran, recession], happenings: [] })[0]).toMatchObject({ rule: 'unknown-happening' });
    expect(decideLinks([proposal(recession, 'happening-1')], { events: [iran, recession], happenings: [] })[0]).toMatchObject({ rule: 'malformed-id' });
    const sameTracker = ev('iran', 'again', '2026-05-02', 'Iran sends proposal', [NPR], { happening: id });
    expect(decideLinks([proposal(sameTracker, id)], { events: [iran, sameTracker], happenings: [] })[0]).toMatchObject({ rule: 'tracker-already-member' });
  });

  it('accepts a link without a shared article when each event tells what the other title says, and only then', () => {
    // The two links rejected for lacking an article until 2026-12-22 (audit of 21 December): both were right.
    const gaza = ev('gaza-war', 'barrot-enters', '2026-12-21', 'French foreign minister Barrot enters Gaza, first such visit since 2023, The National reports', ['https://www.thenationalnews.com/barrot'], {
      detail: 'French Foreign Minister Jean-Noël Barrot briefly entered Gaza to oversee an aid convoy and called on Israel to lift its blockade.',
    });
    const id = happeningId('2026-12-21', 'gaza-war/barrot-enters');
    const other = ev('israel-palestine', 'barrot-gaza', '2026-12-21', 'French foreign minister Barrot briefly enters Gaza and calls on Israel to lift its blockade', ['https://www.aljazeera.com/barrot'], { happening: id, detail: 'Barrot crossed into Gaza on Monday.' });
    const [d] = decideLinks([proposal(other, id)], { events: [gaza, other], happenings: [] });
    expect(d).toMatchObject({ outcome: 'accepted', rule: 'texts-agree', with: ['gaza-war/barrot-enters'], articles: [] });
    // The accepted pair is grouped although no article makes it a candidate.
    const events = [gaza, { ...other, happening: undefined }];
    const key = 'gaza-war/barrot-enters|israel-palestine/barrot-gaza';
    expect(cluster(events, decidedPairs(events, [key], []), new Set(), new Set([key])).happenings).toHaveLength(1);
    expect(cluster(events, decidedPairs(events, [key], [])).happenings).toEqual([]);

    const elsewhere = ev('israel-palestine', 'raid', '2026-12-21', 'Settlers torch three cars in a village near Nablus', ['https://www.aljazeera.com/raid'], { happening: id, detail: 'No one was hurt.' });
    expect(decideLinks([proposal(elsewhere, id)], { events: [gaza, elsewhere], happenings: [] })[0]).toMatchObject({ outcome: 'rejected', rule: 'no-shared-article' });
    expect(decideLinks([proposal(other, id)], { events: [gaza, other], happenings: [], rejected: new Set([key]) })[0]).toMatchObject({ outcome: 'rejected', rule: 'rejected-override' });
  });

  it('checks a happening of the files against all its members and the window', () => {
    const h: Happening = {
      id: 'hp_20260502_abcdef', date: '2026-05-02', title: 't', sources: [], articles: ['x'],
      members: [{ tracker: 'iran', event: 'proposal', date: '2026-05-02', title: iran.title }, { tracker: 'peace', event: 'p', date: '2026-05-03', title: 'p' }],
    };
    const late = { ...recession, date: '2026-05-05', happening: h.id };
    expect(decideLinks([proposal(late, h.id)], { events: [{ ...iran, happening: h.id }, late], happenings: [h] })[0]).toMatchObject({ rule: 'outside-window', target: 'happening' });
    const ok = { ...recession, happening: h.id };
    expect(decideLinks([proposal(ok, h.id)], { events: [{ ...iran, happening: h.id }, ok], happenings: [h] })[0]).toMatchObject({ outcome: 'accepted', target: 'happening' });
    const overridden = decideLinks([proposal(ok, h.id)], { events: [{ ...iran, happening: h.id }, ok], happenings: [h], rejected: new Set(['global-recession-risk/oil-dips|iran/proposal']) });
    expect(overridden[0]).toMatchObject({ rule: 'rejected-override' });
  });

  it('makes ON-06 group a single-signal pair it would otherwise leave apart', () => {
    const id = happeningId('2026-05-02', 'iran/proposal');
    const events = [iran, { ...recession, happening: id }];
    expect(cluster(events, candidatePairs(events)).happenings).toEqual([]);
    const grouped = cluster(events, candidatePairs(events), new Set(), new Set(['global-recession-risk/oil-dips|iran/proposal']));
    expect(grouped.happenings).toHaveLength(1);
    expect(grouped.happenings[0].id).toBe(id); // the id the event carries is kept
    expect(grouped.decisions[0].reason).toMatch(/^ingest link/);
  });
});

describe('setHappeningFields', () => {
  it('removes or restores only the named events', () => {
    const text = '[\n  { "id": "a", "title": "A", "happening": "hp_20260502_aaaaaa" },\n  { "id": "b", "title": "B", "happening": "bad" }\n]\n';
    const out = setHappeningFields(text, true, new Map([['b', undefined]]));
    expect(out).toBe('[\n  { "id": "a", "title": "A", "happening": "hp_20260502_aaaaaa" },\n  { "id": "b", "title": "B" }\n]\n');
    expect(JSON.parse(setHappeningFields(text, true, new Map([['b', 'hp_20260101_bbbbbb']])))[1].happening).toBe('hp_20260101_bbbbbb');
  });
});

describe('runAccept', () => {
  const git = (cwd: string, ...args: string[]) => {
    const r = spawnSync('git', args, { cwd, encoding: 'utf8' });
    if (r.status !== 0) throw new Error(r.stderr);
  };
  const write = (root: string, rel: string, data: unknown) => {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), JSON.stringify(data, null, 2) + '\n');
  };

  it('records both decisions in a new audit file and takes every proposal out of the event file', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ingest-accept-'));
    git(root, 'init', '-q');
    git(root, 'config', 'user.email', 't@example.org');
    git(root, 'config', 'user.name', 't');
    for (const slug of ['iran', 'global-recession-risk']) write(root, `trackers/${slug}/tracker.json`, { slug, status: 'active' });
    write(root, 'trackers/iran/data/events/2026-05-02.json', [{ id: 'proposal', year: 'May 2, 2026', title: iran.title, sources: [{ name: 'NPR', url: NPR, tier: 2 }] }]);
    write(root, 'trackers/global-recession-risk/data/events/2026-05-02.json', [{ id: 'older', year: 'May 2, 2026', title: 'Older', sources: [] }]);
    git(root, 'add', '.');
    git(root, 'commit', '-qm', 'base');

    const id = happeningId('2026-05-02', 'iran/proposal');
    write(root, 'trackers/global-recession-risk/data/events/2026-05-02.json', [
      { id: 'older', year: 'May 2, 2026', title: 'Older', sources: [] },
      { id: 'oil-dips', year: 'May 2, 2026', title: recession.title, sources: [{ name: 'NPR', url: NPR, tier: 2 }], happening: id },
      { id: 'made-up', year: 'May 2, 2026', title: 'Made-up link', sources: [{ name: 'AP', url: OTHER, tier: 2 }], happening: 'hp_20260502_123456' },
    ]);
    const run = runAccept({ root, base: 'HEAD', pipeline: 'nightly', now: new Date('2026-05-03T10:00:00Z') });
    expect(run.decisions.map((d) => [d.event, d.outcome, d.rule])).toEqual([
      ['global-recession-risk/oil-dips', 'accepted', 'candidate-pair'],
      ['global-recession-risk/made-up', 'rejected', 'unknown-happening'],
    ]);
    const evs = JSON.parse(fs.readFileSync(path.join(root, 'trackers/global-recession-risk/data/events/2026-05-02.json'), 'utf8'));
    // Membership is derived data: it lives in ontology/ (the accepted audit
    // record now, ontology/happenings/ once ingest-graph.ts runs), never in
    // the event file. Every other byte of the file is the agent's.
    expect(evs.map((e: { happening?: string }) => e.happening)).toEqual([undefined, undefined, undefined]);
    expect(evs.map((e: { id: string }) => e.id)).toEqual(['older', 'oil-dips', 'made-up']);
    expect(run.filesChanged).toEqual(['trackers/global-recession-risk/data/events/2026-05-02.json']);
    expect(run.auditFile).toBe('ontology/ingest-audit/2026-05/2026-05-03T10-00-00Z-nightly.json');
    expect(loadIngestAudits(root).files).toHaveLength(1);
    expect(acceptedLinks(root).get('global-recession-risk/oil-dips')).toEqual({ happening: id, with: ['iran/proposal'] });
    expect([...acceptedPairKeys(root)]).toEqual(['global-recession-risk/oil-dips|iran/proposal']);
  });

  it('writes nothing when no event proposes a link', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ingest-accept-'));
    git(root, 'init', '-q');
    git(root, 'config', 'user.email', 't@example.org');
    git(root, 'config', 'user.name', 't');
    write(root, 'trackers/iran/tracker.json', { slug: 'iran', status: 'active' });
    write(root, 'trackers/iran/data/events/2026-05-02.json', []);
    git(root, 'add', '.');
    git(root, 'commit', '-qm', 'base');
    write(root, 'trackers/iran/data/events/2026-05-02.json', [{ id: 'x', year: 'May 2, 2026', title: 'X', sources: [] }]);
    const run = runAccept({ root, base: 'HEAD', pipeline: 'hourly-scan', tracker: 'iran', now: new Date() });
    expect(run).toEqual({ decisions: [], auditFile: null, filesChanged: [] });
    expect(fs.existsSync(path.join(root, 'ontology'))).toBe(false);
  });
});
