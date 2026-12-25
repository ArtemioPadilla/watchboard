// End to end without a model: extract → a fake reply → apply (memory and
// write-back) → the workflow's existing per-tracker validation and hash
// recording (`processRun`), on a scratch git repository.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { applyRun, extractRun, readReplies } from './run';
import { chunkInputText, memoryPath, readMemory, sha256 as sha256String } from './string-table';
import { currentTranslationHash, gateVerdict, pendingFiles, processRun, readHashes, sha256 } from '../lib/translation-run';
import { frontFailuresPath, readFrontFailures } from './front-failures';
import { coverageFromDisk } from './coverage';

const NOW = Date.parse('2026-12-14T22:00:00Z');
const ISO = new Date(NOW).toISOString();

const META = {
  heroHeadline: 'Ceasefire Talks Resume in Doha',
  heroSubtitle: 'Both sides report violations overnight',
  dateline: 'DAY 12 — DECEMBER 2026',
  footerNote: 'Sources: Reuters, AP',
  operationName: 'Operation Iron Shield',
  lastUpdated: '2026-12-14T03:00:00.000Z',
  dayCount: 12,
  breaking: true,
};
// Compact on purpose: write-back must not reformat it.
const KPIS_TEXT =
  '[\n  {"id": "deaths", "label": "Confirmed Deaths", "value": "1,200", "color": "red", "source": "UN OCHA", "contested": false, "tier": 1, "lastUpdated": "2026-12-14"},\n' +
  '  {"id": "displaced", "label": "People Displaced", "value": "3.1M", "color": "amber", "source": "UNHCR", "contested": false, "tier": 1, "lastUpdated": "2026-12-13"}\n]\n';
const EVENTS = [
  {
    id: 'talks-resume-2026-12-14',
    year: 'Dec 14, 2026',
    title: 'Negotiators meet in Doha',
    type: 'diplomatic',
    detail: 'Delegations from both sides met for six hours, Qatari officials said.',
    sources: [{ name: 'Reuters', tier: 2, url: 'https://www.reuters.com/x', pole: 'western' }],
  },
];

const ES: Record<string, string> = {
  'Ceasefire Talks Resume in Doha': 'Se reanudan en Doha las conversaciones de cese al fuego',
  'Both sides report violations overnight': 'Ambos bandos reportan violaciones durante la noche',
  'DAY 12 — DECEMBER 2026': 'DÍA 12 — DICIEMBRE DE 2026',
  'Sources: Reuters, AP': 'Fuentes: Reuters, AP',
  'Operation Iron Shield': 'Operation Iron Shield',
  'Confirmed Deaths': 'Muertes confirmadas',
  'People Displaced': 'Personas desplazadas',
  'Negotiators meet in Doha': 'Los negociadores se reúnen en Doha',
  'Delegations from both sides met for six hours, Qatari officials said.':
    'Las delegaciones de ambos bandos se reunieron durante seis horas, según funcionarios cataríes.',
};

let root: string;
const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' });
const put = (rel: string, v: unknown) => {
  const p = join(root, rel);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, typeof v === 'string' ? v : JSON.stringify(v, null, 2) + '\n');
};
const read = (rel: string) => readFileSync(join(root, rel), 'utf8');

/** What a model would write: every id of every chunk, from a dictionary. */
function fakeModel(dir: string, chunks: number, dict: Record<string, string>, tamper?: (id: string, text: string) => string | undefined) {
  for (let i = 1; i <= chunks; i++) {
    const input = JSON.parse(readFileSync(join(dir, `in-${i}.json`), 'utf8')) as Array<{ id: string; text: string }>;
    const out: Record<string, string> = {};
    for (const it of input) {
      const t = tamper?.(it.id, it.text) ?? dict[it.text];
      if (t !== undefined) out[it.id] = t;
    }
    writeFileSync(join(dir, `out-${i}.json`), JSON.stringify(out));
  }
}

function runOnce(opts: { dict?: Record<string, string>; tamper?: (id: string, text: string) => string | undefined; duringModel?: () => void } = {}) {
  const ex = extractRun({ root, locale: 'es', slugs: ['war'], maxChars: 80, maxChunks: 50, now: NOW });
  const dir = join(root, '.translate');
  mkdirSync(dir, { recursive: true });
  ex.state.chunks.forEach((c, i) => writeFileSync(join(dir, `in-${i + 1}.json`), chunkInputText(c)));
  fakeModel(dir, ex.state.chunks.length, opts.dict ?? ES, opts.tamper);
  opts.duringModel?.();
  const { replies, unreadable } = readReplies(dir, ex.state.chunks.length);
  const applied = applyRun({ root, state: ex.state, replies, now: NOW, unreadable });
  rmSync(dir, { recursive: true, force: true });
  const report = processRun({ root, locale: 'es', now: ISO, also: applied.written });
  return { ex, applied, report };
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'translate-run-'));
  git('init', '-q');
  git('config', 'user.email', 't@example.com');
  git('config', 'user.name', 't');
  git('config', 'commit.gpgsign', 'false');
  put('trackers/war/tracker.json', { slug: 'war', status: 'active', temporal: 'live' });
  put('trackers/war/data/meta.json', META);
  put('trackers/war/data/kpis.json', KPIS_TEXT);
  put('trackers/war/data/events/2026-12-14.json', EVENTS);
  git('add', '-A');
  git('commit', '-qm', 'init');
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('string-table run, end to end', () => {
  it('translates strings, writes the locale files, validates them and records the hashes', () => {
    const { ex, applied, report } = runOnce();
    expect(ex.table.stats.distinct).toBe(Object.keys(ES).length);
    expect(ex.table.chunks.length).toBeGreaterThan(1); // maxChars 80 forces several chunks

    expect(applied.accepted).toBe(Object.keys(ES).length);
    expect(applied.rejected).toEqual([]);
    expect(applied.written.sort()).toEqual([
      'trackers/war/data-es/events/2026-12-14.json',
      'trackers/war/data-es/kpis.json',
      'trackers/war/data-es/meta.json',
    ]);

    // Validation published the tracker and recorded the English bytes' hashes
    // (what the per-file serving of #591 compares with).
    expect(report.rejected).toEqual([]);
    expect(report.published).toEqual([{ slug: 'war', files: ['events/2026-12-14.json', 'kpis.json', 'meta.json'] }]);
    const hashes = readHashes(join(root, 'trackers/war')).locales.es.hashes;
    for (const rel of ['meta.json', 'kpis.json', 'events/2026-12-14.json']) {
      expect(hashes[rel]).toBe(currentTranslationHash(join(root, 'trackers/war'), 'es', rel));
    }
    expect(pendingFiles(join(root, 'trackers/war'), 'es')).toEqual([]);

    // Non-translatable bytes are the English bytes: the compact KPI layout,
    // lastUpdated, values, sources.
    const kpisEs = read('trackers/war/data-es/kpis.json');
    expect(kpisEs).toBe(KPIS_TEXT.replace('"Confirmed Deaths"', '"Muertes confirmadas"').replace('"People Displaced"', '"Personas desplazadas"'));
    const metaEs = JSON.parse(read('trackers/war/data-es/meta.json'));
    expect(metaEs.lastUpdated).toBe(META.lastUpdated);
    expect(metaEs.heroHeadline).toBe(ES[META.heroHeadline]);
    expect(JSON.parse(read('trackers/war/data-es/events/2026-12-14.json'))[0].sources).toEqual(EVENTS[0].sources);

    // The memory holds every string, keyed by sha256 of the English.
    const m = readMemory(root, 'es');
    expect(Object.keys(m.entries)).toHaveLength(Object.keys(ES).length);
    expect(m.entries[sha256String('Confirmed Deaths')]).toEqual({ t: 'Muertes confirmadas', d: '2026-12-14' });
    expect(gateVerdict(report, 3, true, applied.memoryAdded).ok).toBe(true);
  });

  it('a value edit leaves the file current; the write-back brings it up to date without the model', () => {
    runOnce();
    git('add', '-A');
    git('commit', '-qm', 'es run');
    // The nightly moves a KPI value; no string changed.
    put('trackers/war/data/kpis.json', KPIS_TEXT.replace('"1,200"', '"1,350"'));
    git('commit', '-qam', 'nightly');

    // Version-3 hashes cover the text only: nothing to translate.
    expect(pendingFiles(join(root, 'trackers/war'), 'es')).toEqual([]);
    const ex = extractRun({ root, locale: 'es', slugs: ['war'], maxChars: 80, maxChunks: 50, now: NOW });
    // Two left, the topic's newest title and its first screen (page-words.ts), which the memory holds.
    expect(ex.table.stats.pendingFiles).toBe(2);
    expect(ex.table.chunks).toEqual([]);
    const applied = applyRun({ root, state: ex.state, replies: [], now: NOW });
    expect(applied.written).toEqual(['trackers/war/data-es/kpis.json']);
    expect(applied.resynced).toBe(1);
    const report = processRun({ root, locale: 'es', now: ISO, also: applied.written });
    expect(report.published).toEqual([{ slug: 'war', files: ['kpis.json'] }]);
    expect(JSON.parse(read('trackers/war/data-es/kpis.json'))[0]).toMatchObject({ label: 'Muertes confirmadas', value: '1,350' });
  });

  it('rejects English left in, and the file it belongs to stays pending', () => {
    const { applied, report } = runOnce({ tamper: (_id, text) => (text === 'Negotiators meet in Doha' ? text : undefined) });
    expect(applied.rejected.map((r) => [r.text, r.reason])).toEqual([['Negotiators meet in Doha', 'identical to the English']]);
    expect(applied.written.sort()).toEqual(['trackers/war/data-es/kpis.json', 'trackers/war/data-es/meta.json']);
    expect(report.published[0].files).toEqual(['kpis.json', 'meta.json']);
    expect(pendingFiles(join(root, 'trackers/war'), 'es')).toEqual(['events/2026-12-14.json']);
  });

  it('undoes anything the model changed under trackers/ before writing back', () => {
    const { applied, report } = runOnce({
      duringModel: () => {
        put('trackers/war/data/meta.json', { ...META, lastUpdated: '2030-01-01T00:00:00.000Z' });
        put('trackers/war/data-es/meta.json', { hacked: true });
      },
    });
    expect(applied.undone.sort()).toEqual(['trackers/war/data-es/meta.json', 'trackers/war/data/meta.json']);
    expect(JSON.parse(read('trackers/war/data/meta.json')).lastUpdated).toBe(META.lastUpdated);
    expect(JSON.parse(read('trackers/war/data-es/meta.json')).lastUpdated).toBe(META.lastUpdated);
    expect(report.outOfScope).toEqual([]);
    expect(report.rejected).toEqual([]);
  });

  it('a run whose replies are missing publishes nothing and the gate is red', () => {
    const ex = extractRun({ root, locale: 'es', slugs: ['war'], maxChars: 80, maxChunks: 50, now: NOW });
    const { replies, unreadable } = readReplies(join(root, 'nowhere'), ex.state.chunks.length);
    expect(unreadable).toHaveLength(ex.state.chunks.length);
    const applied = applyRun({ root, state: ex.state, replies, now: NOW });
    expect(applied.memoryAdded).toBe(0);
    expect(applied.written).toEqual([]);
    expect(existsSync(memoryPath(root, 'es'))).toBe(false);
    const report = processRun({ root, locale: 'es', now: ISO, also: applied.written });
    expect(gateVerdict(report, 3, false, applied.memoryAdded).ok).toBe(false);
  });

  it('reads a reply wrapped in a Markdown fence, and names an unreadable one', () => {
    const dir = join(root, 'replies');
    mkdirSync(dir);
    writeFileSync(join(dir, 'out-1.json'), '```json\n{"s1": "Muertes"}\n```\n');
    writeFileSync(join(dir, 'out-2.json'), '{"s2": ');
    const { replies, unreadable } = readReplies(dir, 3);
    expect(replies[0]).toEqual({ s1: 'Muertes' });
    expect(replies[1]).toBeUndefined();
    expect(unreadable).toEqual([expect.stringMatching(/^chunk 2: not valid JSON/), 'chunk 3: no reply']);
  });

  it('a partial run that completes no file still counts: the memory is progress', () => {
    const { applied, report } = runOnce({ dict: { 'Confirmed Deaths': 'Muertes confirmadas' } });
    expect(applied.written).toEqual([]);
    expect(applied.memoryAdded).toBe(1);
    expect(report.published).toEqual([]);
    expect(gateVerdict(report, 3, true, applied.memoryAdded).ok).toBe(true);
    expect(gateVerdict(report, 3, false, applied.memoryAdded).ok).toBe(false);
  });

  it('seeds the memory from a published translation that is still current', () => {
    put('trackers/war/data-es/kpis.json', KPIS_TEXT.replace('"Confirmed Deaths"', '"Muertes confirmadas"').replace('"People Displaced"', '"Personas desplazadas"'));
    // A version-2 file (bytes of the English): upgraded on read.
    put('trackers/war/translation-hashes.json', { version: 2, locales: { es: { lastTranslated: '2026-12-10T00:00:00Z', hashes: { 'kpis.json': sha256(KPIS_TEXT) } } } });
    git('add', '-A');
    git('commit', '-qm', 'old es kpis');
    const ex = extractRun({ root, locale: 'es', slugs: ['war'], maxChars: 1e5, maxChunks: 5, now: NOW });
    const sent = ex.table.chunks.flat().map((i) => i.text);
    expect(sent).not.toContain('Confirmed Deaths');
    expect(sent).toContain('Ceasefire Talks Resume in Doha');
  });

  it('records a front string rejected twice, reports it once, and clears it once accepted', () => {
    const copyHeadline = (_id: string, text: string) => (text === META.heroHeadline ? text : undefined);
    const first = runOnce({ tamper: copyHeadline });
    expect(first.applied.rejected.map((r) => r.text)).toEqual([META.heroHeadline]);
    expect(first.applied.frontAlerts).toEqual([]);
    expect(first.applied.frontStateChanged).toBe(true);
    const rec = readFrontFailures(root, 'es').items[sha256String(META.heroHeadline)];
    expect(rec).toMatchObject({ count: 1, reason: 'identical to the English', src: 'war/meta.json', f: 'meta.json heroHeadline' });
    // The hero stays English (meta.json not written), the rest is published.
    expect(pendingFiles(join(root, 'trackers/war'), 'es')).toEqual(['meta.json']);
    git('add', '-A');
    git('commit', '-qm', 'run 1');

    const second = runOnce({ tamper: copyHeadline });
    expect(second.applied.frontAlerts.map((a) => [a.count, a.src])).toEqual([[2, 'war/meta.json']]);
    expect(readFrontFailures(root, 'es').items[sha256String(META.heroHeadline)].alertedAt).toBe('2026-12-14');
    git('add', '-A');
    git('commit', '-qm', 'run 2');

    // Third failure in the same week: on record, not reported again.
    const third = runOnce({ tamper: copyHeadline });
    expect(third.applied.frontAlerts).toEqual([]);
    expect(readFrontFailures(root, 'es').items[sha256String(META.heroHeadline)].count).toBe(3);
    git('add', '-A');
    git('commit', '-qm', 'run 3');

    // Accepted: the record goes, the hero is written.
    const fixed = runOnce();
    expect(fixed.applied.written).toEqual(['trackers/war/data-es/meta.json']);
    expect(readFrontFailures(root, 'es').items).toEqual({});
  });

  it('the daily write-back (no chunks) leaves the front record alone', () => {
    const applied = applyRun({ root, state: { locale: 'es', slugs: ['war'], chunks: [] }, replies: [], now: NOW, undo: false });
    expect(applied.frontStateChanged).toBe(false);
    expect(existsSync(frontFailuresPath(root, 'es'))).toBe(false);
  });

  it('coverage by tier counts meta, kpis and recent partitions, before and after a run', () => {
    const before = coverageFromDisk(join(root, 'trackers'), ['war'], 'es', NOW);
    expect(before.meta).toEqual({ done: 0, total: 1 });
    expect(before.metaMissing).toEqual(['war']);
    expect(before.recentEvents).toEqual({ done: 0, total: 1 });
    runOnce();
    const after = coverageFromDisk(join(root, 'trackers'), ['war'], 'es', NOW);
    expect(after.meta).toEqual({ done: 1, total: 1 });
    expect(after.kpis).toEqual({ done: 1, total: 1 });
    expect(after.recentEvents).toEqual({ done: 1, total: 1 });
    expect(after.metaMissing).toEqual([]);
  });
});
