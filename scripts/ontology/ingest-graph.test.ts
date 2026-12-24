import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { afterAll, describe, expect, it } from 'vitest';
import { ingest, touchedEvents } from './ingest-graph';
import { loadCatalog, run, writeAll } from './extract-entities';
import { fullPlan } from './build-happenings';
import { loadCorpus } from './lib/corpus';
import { mergeIncremental, writeMonthFiles } from './lib/happening-store';

// A two-tracker fixture: the same strike told by both trackers on 10 Dec
// (a happening), then a run that adds the resumption of talks on 12 Dec to
// both. The write-time path must leave ontology/ exactly as a full rebuild
// of the grown corpus does.
const tmp: string[] = [];
afterAll(() => { for (const d of tmp) fs.rmSync(d, { recursive: true, force: true }); });

const prov = { method: 'curated', source: 'fixture', selection: 'fixture', fetchedAt: '2026-12-01T00:00:00.000Z', script: 'fixture' };
const write = (root: string, rel: string, v: unknown) => {
  fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  fs.writeFileSync(path.join(root, rel), typeof v === 'string' ? v : JSON.stringify(v, null, 2) + '\n');
};
const ev = (id: string, year: string, title: string, url: string, detail = '') => ({ id, year, title, type: 'military', detail, sources: [{ name: 'Reuters', url, tier: 2 }] });

function fixture(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ingest-graph-'));
  tmp.push(root);
  write(root, 'trackers/alpha/tracker.json', { slug: 'alpha', name: 'Alpha', status: 'active', country: 'YE', related: [{ slug: 'beta' }] });
  write(root, 'trackers/beta/tracker.json', { slug: 'beta', name: 'Beta', status: 'active', country: 'SA', related: [{ slug: 'alpha' }] });
  write(root, 'ontology/entities/states.json', {
    version: 1, kind: 'state', provenance: prov,
    entities: [
      { id: 'Q805', kind: 'state', labels: { en: 'Yemen' }, aliases: {}, iso2: 'YE' },
      { id: 'Q851', kind: 'state', labels: { en: 'Saudi Arabia' }, aliases: {}, iso2: 'SA' },
    ],
  });
  write(root, 'ontology/entities/armed-groups.json', {
    version: 1, kind: 'armed_group', provenance: prov,
    entities: [{ id: 'Q1024214', kind: 'armed_group', labels: { en: 'Houthis' }, aliases: {}, corpus: { term: 'Houthis', events: 12, trackers: 2 } }],
  });
  write(root, 'ontology/entities/audit/actors.json', { version: 1, decisions: [{ term: 'Houthis', qid: 'Q1024214', outcome: 'accepted' }] });
  write(root, 'ontology/entities/overrides.json', { version: 1, reject: [], pin: [], dropSurfaces: [] });
  write(root, 'trackers/alpha/data/events/2026-12-10.json', [ev('strike', 'Dec 10, 2026', 'Houthis strike Riyadh airport with drones', 'https://www.reuters.com/world/a1', 'The Houthis said the strike hit Saudi Arabia.')]);
  write(root, 'trackers/beta/data/events/2026-12-10.json', [ev('riyadh-strike', 'Dec 10, 2026', 'Houthis strike Riyadh airport with drones overnight', 'https://www.reuters.com/world/a1')]);
  return root;
}

function grow(root: string): void {
  write(root, 'trackers/alpha/data/events/2026-12-12.json', [ev('talks', 'Dec 12, 2026', 'Yemen peace talks resume in Muscat', 'https://www.reuters.com/world/a2', 'Yemen and Saudi Arabia met.')]);
  write(root, 'trackers/beta/data/events/2026-12-12.json', [ev('muscat-talks', 'Dec 12, 2026', 'Yemen peace talks resume in Muscat today', 'https://www.reuters.com/world/a2')]);
}

/** The Monday refresh, on the corpus as it is: both writers, the full way. */
function fullRebuild(root: string): void {
  const catalog = loadCatalog(path.join(root, 'ontology', 'entities'));
  const r = run({ root, catalog });
  writeAll(path.join(root, 'ontology', 'event-entities'), r.perTracker, catalog, r.summary);
  const corpus = loadCorpus({ root });
  writeMonthFiles(path.join(root, 'ontology', 'happenings'), fullPlan(root, corpus).result.happenings, { prune: true });
}

function snapshot(root: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const dir of ['ontology/event-entities', 'ontology/happenings']) {
    const abs = path.join(root, dir);
    for (const f of fs.existsSync(abs) ? fs.readdirSync(abs).sort() : []) if (!f.startsWith('_')) out[`${dir}/${f}`] = fs.readFileSync(path.join(abs, f), 'utf8');
  }
  return out;
}

describe('write-time ingestion equals the weekly full rebuild', () => {
  it('produces the same ontology files on a fixture', () => {
    const a = fixture();
    fullRebuild(a);
    expect(Object.keys(snapshot(a))).toEqual(['ontology/event-entities/alpha.json', 'ontology/event-entities/beta.json', 'ontology/happenings/2026-12.json']);
    const b = fixture();
    fullRebuild(b);
    grow(a);
    grow(b);

    // Incremental on a, full on b.
    const r = ingest(a, { keys: new Set(['alpha/talks', 'beta/muscat-talks']), removed: new Set(), trackers: new Set(['alpha', 'beta']) });
    expect(r.entities.events).toBe(2);
    expect(r.happenings.touchedGrouped).toBe(2);
    fullRebuild(b);
    expect(snapshot(a)).toEqual(snapshot(b));

    const hp = JSON.parse(fs.readFileSync(path.join(a, 'ontology/happenings/2026-12.json'), 'utf8')).happenings;
    expect(hp).toHaveLength(2);
    const alpha = JSON.parse(fs.readFileSync(path.join(a, 'ontology/event-entities/alpha.json'), 'utf8')).events;
    expect(alpha.talks.entities).toContain('Q805');
    // Event files are never touched.
    expect(fs.readFileSync(path.join(a, 'trackers/alpha/data/events/2026-12-12.json'), 'utf8')).not.toMatch(/happening/);
  });

  it('removes a deleted event from the entities file and from its happening', () => {
    const a = fixture();
    fullRebuild(a);
    write(a, 'trackers/beta/data/events/2026-12-10.json', []);
    ingest(a, { keys: new Set(), removed: new Set(['beta/riyadh-strike']), trackers: new Set(['beta']) });
    const b = fixture();
    write(b, 'trackers/beta/data/events/2026-12-10.json', []);
    fullRebuild(b);
    expect(snapshot(a)).toEqual(snapshot(b));
  });

  it('finds the touched events against a git base', () => {
    const a = fixture();
    const git = (...args: string[]) => spawnSync('git', ['-C', a, ...args], { encoding: 'utf8' });
    git('init', '-q');
    git('-c', 'user.email=t@t', '-c', 'user.name=t', 'add', '.');
    git('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'base');
    grow(a);
    // A changed title counts; an untouched event does not.
    write(a, 'trackers/beta/data/events/2026-12-10.json', [ev('riyadh-strike', 'Dec 10, 2026', 'Houthi drones strike Riyadh airport', 'https://www.reuters.com/world/a1')]);
    const t = touchedEvents(a, 'HEAD');
    expect([...t.keys].sort()).toEqual(['alpha/talks', 'beta/muscat-talks', 'beta/riyadh-strike']);
    expect(touchedEvents(a, 'HEAD', 'alpha').keys).toEqual(new Set(['alpha/talks']));
    // A day whose only event was joined to another leaves no file, and its event goes too.
    fs.rmSync(path.join(a, 'trackers/beta/data/events/2026-12-10.json'));
    expect([...touchedEvents(a, 'HEAD').removed]).toContain('beta/riyadh-strike');
  });
});

describe('mergeIncremental', () => {
  const h = (id: string, date: string, members: [string, string][]) => ({
    id, date, title: 't', sources: [], articles: [],
    members: members.map(([tracker, event]) => ({ tracker, event, date, title: 't' })),
  });
  it('replaces what a planned happening overlaps and keeps the rest byte for byte', () => {
    const old = [h('hp_20261210_aaaaaa', '2026-12-10', [['a', 'x'], ['b', 'y']]), h('hp_20261201_bbbbbb', '2026-12-01', [['a', 'p'], ['c', 'q']])];
    const planned = [h('hp_20261210_aaaaaa', '2026-12-10', [['a', 'x'], ['b', 'y'], ['c', 'z']])];
    const out = mergeIncremental(old, planned, new Set(['c/z']), () => true);
    expect(out.map((x) => x.id)).toEqual(['hp_20261201_bbbbbb', 'hp_20261210_aaaaaa']);
    expect(out[1].members).toHaveLength(3);
    expect(out[0]).toBe(old[1]);
  });
  it('drops a member that is gone and a happening left with one tracker', () => {
    const old = [h('hp_20261210_aaaaaa', '2026-12-10', [['a', 'x'], ['b', 'y']])];
    expect(mergeIncremental(old, [], new Set(['b/y']), (k) => k !== 'b/y')).toEqual([]);
  });
});
