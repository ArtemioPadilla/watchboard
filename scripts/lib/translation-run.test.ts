import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  buildPlan,
  compareDigests,
  compareToSource,
  gateVerdict,
  migrateHashes,
  parsePorcelainZ,
  pendingFiles,
  processRun,
  readHashes,
  serializeHashes,
  sha256,
  specKeyFor,
  translationHashOfText,
} from './translation-run';

const META = {
  heroHeadline: 'Ceasefire collapses',
  heroSubtitle: 'Both sides report violations',
  dateline: 'Day 1,508 — April 12, 2026',
  footerNote: 'Sources: Reuters',
  operationName: 'Operation X',
  lastUpdated: '2026-12-07T00:00:00Z',
  dayCount: 1508,
  breaking: false,
};
const KPIS = [
  { id: 'k1', label: 'Casualties', value: '1,200', color: 'red', source: 'UN', contested: false, tier: 1, lastUpdated: '2026-12-07' },
];
const META_ES = { ...META, heroHeadline: 'Colapsa el alto al fuego', heroSubtitle: 'Ambos bandos reportan violaciones' };
const KPIS_ES = [{ ...KPIS[0], label: 'Víctimas' }];

const json = (v: unknown) => JSON.stringify(v, null, 2) + '\n';

describe('migrateHashes', () => {
  const upgrade = (locale: string, rel: string, bytes: string) => (bytes === 'gone' ? null : `${locale}:${rel}:${bytes}`);

  it('attributes a version-1 file to the one locale it names, and to no other', () => {
    const v1 = { locale: 'fr', lastTranslated: '2026-12-02T17:16:11.478Z', hashes: { 'meta.json': 'aa', 'kpis.json': 'bb' } };
    const v3 = migrateHashes(v1, upgrade);
    expect(v3).toEqual({
      version: 3,
      locales: { fr: { lastTranslated: '2026-12-02T17:16:11.478Z', hashes: { 'meta.json': 'fr:meta.json:aa', 'kpis.json': 'fr:kpis.json:bb' } } },
    });
    // The bug: a single shared "locale" meant fr marked es and pt as done.
    expect(v3.locales.es).toBeUndefined();
    expect(v3.locales.pt).toBeUndefined();
  });

  it('upgrades version-2 byte hashes through `upgrade` and drops what it cannot place', () => {
    const v2 = { version: 2, locales: { es: { lastTranslated: 't', hashes: { 'meta.json': 'x', 'kpis.json': 'gone' } }, fr: { hashes: {} } } };
    expect(migrateHashes(v2, upgrade)).toEqual({ version: 3, locales: { es: { lastTranslated: 't', hashes: { 'meta.json': 'es:meta.json:x' } }, fr: { hashes: {} } } });
    // Without an upgrade a byte hash means nothing to version 3: dropped (pending), never misread.
    expect(migrateHashes(v2)).toEqual({ version: 3, locales: { es: { lastTranslated: 't', hashes: {} }, fr: { hashes: {} } } });
  });

  it('keeps a version-3 file as it is', () => {
    const v3 = { version: 3, locales: { es: { lastTranslated: 't', hashes: { 'meta.json': 'x' } }, fr: { hashes: {} } } };
    expect(migrateHashes(v3, upgrade)).toEqual(v3);
  });

  it('drops hashes that name no locale rather than guessing one', () => {
    expect(migrateHashes({ hashes: { 'meta.json': 'x' } }, upgrade)).toEqual({ version: 3, locales: {} });
    expect(migrateHashes(null)).toEqual({ version: 3, locales: {} });
    expect(migrateHashes([1, 2])).toEqual({ version: 3, locales: {} });
  });

  it('serialises deterministically, so a no-op migration is a no-op diff', () => {
    const a = serializeHashes(migrateHashes({ version: 3, locales: { pt: { hashes: { b: '2', a: '1' } }, es: { hashes: {} } } }));
    const b = serializeHashes(migrateHashes(JSON.parse(a)));
    expect(a).toBe(b);
    expect(Object.keys(JSON.parse(a).locales)).toEqual(['es', 'pt']);
  });
});

describe('specKeyFor', () => {
  it('maps data files and event partitions to their translation spec', () => {
    expect(specKeyFor('meta.json')).toBe('meta.json');
    expect(specKeyFor('events/2026-12-01.json')).toBe('events/*.json');
    expect(specKeyFor('digests.json')).toBe('digests.json');
    expect(specKeyFor('update-log.json')).toBeUndefined();
    expect(specKeyFor('map-lines.json')).toBeUndefined();
    expect(specKeyFor('events/sub/x.json')).toBeUndefined();
    expect(specKeyFor('toString')).toBeUndefined();
  });
});

describe('compareToSource', () => {
  const metaSpec = ['heroHeadline', 'heroSubtitle', 'dateline', 'footerNote', 'operationName'];

  it('accepts a file that differs only in translatable strings', () => {
    expect(compareToSource(META, META_ES, metaSpec)).toEqual([]);
    expect(compareToSource(KPIS, KPIS_ES, ['[].label', '[].contestNote', '[].deltaNote'])).toEqual([]);
  });

  it('rejects a missing or extra key (the April files lack `breaking`)', () => {
    const { breaking: _b, ...old } = META_ES;
    expect(compareToSource(META, old, metaSpec)).toEqual(['(root): missing keys breaking']);
    expect(compareToSource(META, { ...META_ES, extra: 1 }, metaSpec)).toEqual(['(root): unexpected keys extra']);
  });

  it('rejects a changed non-translatable value and a different array length', () => {
    expect(compareToSource(META, { ...META_ES, dayCount: 1507 }, metaSpec)[0]).toContain('dayCount: must be copied');
    const spec = ['[].label'];
    expect(compareToSource(KPIS, [...KPIS_ES, ...KPIS_ES], spec)).toEqual(['(root): array length 2, English has 1']);
    expect(compareToSource(KPIS, [{ ...KPIS_ES[0], value: '1.200' }], spec)[0]).toContain('[0].value');
  });

  it('follows nested paths such as [].events[].title', () => {
    const src = [{ era: 'War', events: [{ id: 'e', title: 'Strike', detail: 'D', year: '2026' }] }];
    const ok = [{ era: 'Guerra', events: [{ id: 'e', title: 'Ataque', detail: 'D es', year: '2026' }] }];
    const spec = ['[].era', '[].events[].title', '[].events[].detail'];
    expect(compareToSource(src, ok, spec)).toEqual([]);
    const bad = [{ era: 'Guerra', events: [{ id: 'e2', title: 'Ataque', detail: 'D', year: '2026' }] }];
    expect(compareToSource(src, bad, spec)[0]).toContain('[0].events[0].id');
  });

  it('rejects a meta.json whose lastUpdated is not the English one — the locale pages rely on it', () => {
    expect(compareToSource(META, { ...META_ES, lastUpdated: '2026-12-08T00:00:00Z' }, metaSpec)[0]).toContain(
      'lastUpdated: must be copied',
    );
  });

  it('rejects an emptied translation', () => {
    expect(compareToSource(META, { ...META_ES, heroHeadline: ' ' }, metaSpec)).toEqual(['heroHeadline: translation is empty']);
  });
});

describe('compareDigests', () => {
  const EN = [
    { date: '2026-12-07', title: 'Update A', summary: 'A', sectionsUpdated: ['kpis'] },
    { date: '2026-12-06', title: 'Update B', summary: 'B' },
  ];
  const spec = ['[].title', '[].summary'];

  it('accepts the newest entries translated, in order, stopping early', () => {
    expect(compareDigests(EN, [{ ...EN[0], title: 'Actualización A', summary: 'A es' }], spec)).toEqual([]);
  });

  it('rejects a skipped or reordered entry, an empty log and a longer one', () => {
    expect(compareDigests(EN, [{ ...EN[1], title: 'B es' }], spec).join(' ')).toContain('[0].date');
    expect(compareDigests(EN, [], spec)).toEqual(['(root): no entries']);
    // Nothing to translate is not a bad translation: it held back the Spanish of all of markets.
    expect(compareDigests([], [], spec)).toEqual([]);
    expect(compareDigests(EN, [...EN, EN[0]], spec)[0]).toContain('3 entries');
  });
});

describe('parsePorcelainZ', () => {
  it('reads modified, untracked and renamed entries', () => {
    const out = ' M trackers/a/data-es/meta.json\0?? trackers/b/data-es/kpis.json\0R  trackers/c/new.json\0trackers/c/old.json\0';
    expect(parsePorcelainZ(out)).toEqual([
      { path: 'trackers/a/data-es/meta.json', untracked: false },
      { path: 'trackers/b/data-es/kpis.json', untracked: true },
      { path: 'trackers/c/new.json', untracked: false },
    ]);
  });
});

describe('gateVerdict', () => {
  const t = (slug: string) => ({ slug, files: ['meta.json'] });

  it('is red when work was pending and nothing was published — the old green no-op', () => {
    expect(gateVerdict({ published: [], rejected: [] }, 30, false).ok).toBe(false);
  });

  it('is red when any tracker was rejected, even if others were published', () => {
    const v = gateVerdict({ published: [t('a')], rejected: [{ ...t('b'), problems: ['x'] }] }, 2, true);
    expect(v.ok).toBe(false);
    expect(v.reason).toContain('b');
    expect(v.reason).toContain('1 published');
  });

  it('is red when validated work was not pushed', () => {
    expect(gateVerdict({ published: [t('a')], rejected: [] }, 1, false).ok).toBe(false);
  });

  it('counts strings added to the translation memory as progress, if pushed', () => {
    expect(gateVerdict({ published: [], rejected: [] }, 30, true, 120)).toMatchObject({ ok: true });
    expect(gateVerdict({ published: [], rejected: [] }, 30, false, 120).ok).toBe(false);
    expect(gateVerdict({ published: [], rejected: [] }, 30, true, 0).ok).toBe(false);
  });

  it('is green when everything validated was pushed, or nothing was pending', () => {
    expect(gateVerdict({ published: [t('a')], rejected: [] }, 1, true).ok).toBe(true);
    expect(gateVerdict({ published: [], rejected: [] }, 0, false).ok).toBe(true);
  });
});

// ── Against a real git repository ─────────────────────────────────────────

let root: string;
const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' });
const put = (rel: string, v: unknown) => {
  const p = join(root, rel);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, typeof v === 'string' ? v : json(v));
};
const read = (rel: string) => readFileSync(join(root, rel), 'utf8');

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'translation-run-'));
  git('init', '-q');
  git('config', 'user.email', 't@example.com');
  git('config', 'user.name', 't');
  git('config', 'commit.gpgsign', 'false');
  for (const slug of ['good', 'bad', 'old']) {
    put(`trackers/${slug}/data/meta.json`, META);
    put(`trackers/${slug}/data/kpis.json`, KPIS);
  }
  // `old` has an April-era Spanish file without `breaking`: it fails structure
  // validation and, before this change, blocked every other tracker's commit.
  const { breaking: _b, ...aprilMeta } = META_ES;
  put('trackers/old/data-es/meta.json', aprilMeta);
  // Every tracker's hash file says fr, as all 134 did on 2026-12-07.
  for (const slug of ['good', 'bad', 'old']) {
    put(`trackers/${slug}/translation-hashes.json`, {
      locale: 'fr',
      lastTranslated: '2026-12-02T17:16:11.478Z',
      hashes: { 'meta.json': sha256(read(`trackers/${slug}/data/meta.json`)) },
    });
  }
  git('add', '-A');
  git('commit', '-qm', 'init');
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('pendingFiles / buildPlan', () => {
  it('a fr hash does not mark es as translated', () => {
    expect(pendingFiles(join(root, 'trackers/good'), 'es')).toEqual(['kpis.json', 'meta.json']);
  });

  it('a file is pending when its translation is missing even if the hash matches', () => {
    // fr has the meta hash but no data-fr/ files at all.
    expect(pendingFiles(join(root, 'trackers/good'), 'fr')).toEqual(['kpis.json', 'meta.json']);
  });

  it('lists only trackers with pending work, Phase 1 first', () => {
    put('trackers/good/data/events/2026-12-01.json', [{ id: 'e', year: '2026', title: 'T', detail: 'D' }]);
    const plan = buildPlan(join(root, 'trackers'), ['good'], 'es');
    expect(plan.trackers).toEqual([{ slug: 'good', files: ['meta.json', 'kpis.json'], pendingEvents: 1 }]);
    expect(plan.pendingFiles).toBe(3);
  });
});

describe('processRun', () => {
  const NOW = '2026-12-08T22:30:00.000Z';

  it('validates and records `also` files git sees no change in, and only this locale\'s', () => {
    // A translation committed earlier without a hash (e.g. a version-1 file
    // that was dropped): byte-identical to what the write-back produces.
    put('trackers/good/data-es/meta.json', META_ES);
    git('add', '-A');
    git('commit', '-qm', 'es meta without a hash');
    expect(pendingFiles(join(root, 'trackers/good'), 'es')).toContain('meta.json');
    expect(processRun({ root, locale: 'es', now: NOW }).published).toEqual([]); // git sees nothing
    const report = processRun({
      root,
      locale: 'es',
      now: NOW,
      also: ['trackers/good/data-es/meta.json', 'trackers/good/data-fr/meta.json', 'trackers/good/data/meta.json'],
    });
    expect(report.published).toEqual([{ slug: 'good', files: ['meta.json'] }]);
    expect(readHashes(join(root, 'trackers/good')).locales.es.hashes['meta.json']).toBe(translationHashOfText('meta.json', read('trackers/good/data/meta.json')));
    expect(pendingFiles(join(root, 'trackers/good'), 'es')).toEqual(['kpis.json']);
  });

  it('keeps a digests prefix pending until it covers the whole English log', () => {
    const digests = [
      { date: '2026-12-08', title: 'New', summary: 'Newest', sectionsUpdated: [] },
      { date: '2026-12-07', title: 'Old', summary: 'Older', sectionsUpdated: [] },
    ];
    put('trackers/good/data/digests.json', digests);
    put('trackers/good/data-es/digests.json', [{ ...digests[0], title: 'Nuevo', summary: 'Lo más reciente' }]);
    put('trackers/good/translation-hashes.json', {
      version: 2,
      locales: { es: { hashes: { 'digests.json': sha256(read('trackers/good/data/digests.json')) } } },
    });
    expect(pendingFiles(join(root, 'trackers/good'), 'es')).toContain('digests.json');
    put('trackers/good/data-es/digests.json', [
      { ...digests[0], title: 'Nuevo', summary: 'Lo más reciente' },
      { ...digests[1], title: 'Viejo', summary: 'Anterior' },
    ]);
    expect(pendingFiles(join(root, 'trackers/good'), 'es')).not.toContain('digests.json');
  });

  it('publishes the trackers that validate and undoes only the one that does not', () => {
    put('trackers/good/data-es/meta.json', META_ES);
    put('trackers/good/data-es/kpis.json', KPIS_ES);
    put('trackers/bad/data-es/meta.json', { ...META_ES, dayCount: 1 });
    put('trackers/bad/data-es/kpis.json', KPIS_ES);

    const report = processRun({ root, locale: 'es', now: NOW });

    expect(report.published).toEqual([{ slug: 'good', files: ['kpis.json', 'meta.json'] }]);
    expect(report.rejected.map((r) => r.slug)).toEqual(['bad']);
    expect(report.rejected[0].problems[0]).toContain('dayCount');
    // The stale April file in `old` was not touched by this run and does not
    // block anything.
    expect(report.rejected.map((r) => r.slug)).not.toContain('old');

    // The artefacts: good's translation is there, bad's is gone.
    expect(JSON.parse(read('trackers/good/data-es/meta.json')).heroHeadline).toBe('Colapsa el alto al fuego');
    expect(existsSync(join(root, 'trackers/bad/data-es/meta.json'))).toBe(false);
    expect(existsSync(join(root, 'trackers/bad/data-es/kpis.json'))).toBe(false);

    // Hashes recorded under es only for good, fr left as it was.
    const good = readHashes(join(root, 'trackers/good'));
    expect(good.locales.es.lastTranslated).toBe(NOW);
    expect(good.locales.es.hashes['meta.json']).toBe(translationHashOfText('meta.json', read('trackers/good/data/meta.json')));
    expect(good.locales.fr.lastTranslated).toBe('2026-12-02T17:16:11.478Z');
    expect(JSON.parse(read('trackers/bad/translation-hashes.json')).locale).toBe('fr'); // untouched

    expect(report.stage.sort()).toEqual([
      'trackers/good/data-es/kpis.json',
      'trackers/good/data-es/meta.json',
      'trackers/good/translation-hashes.json',
    ]);
    // And es is no longer pending for good, while fr still is.
    expect(pendingFiles(join(root, 'trackers/good'), 'es')).toEqual([]);
    expect(pendingFiles(join(root, 'trackers/good'), 'fr')).toEqual(['kpis.json', 'meta.json']);
  });

  it('a later fr run still sees es as done, and the reverse', () => {
    put('trackers/good/data-es/meta.json', META_ES);
    processRun({ root, locale: 'es', now: NOW });
    git('add', '-A');
    git('commit', '-qm', 'es run');
    put('trackers/good/data-fr/meta.json', { ...META, heroHeadline: 'Le cessez-le-feu s’effondre' });
    processRun({ root, locale: 'fr', now: NOW });
    const h = readHashes(join(root, 'trackers/good'));
    expect(Object.keys(h.locales).sort()).toEqual(['es', 'fr']);
    expect(pendingFiles(join(root, 'trackers/good'), 'es')).toEqual(['kpis.json']);
  });

  it('undoes edits outside data-{locale}/: English data, other locales, hash files', () => {
    put('trackers/good/data/meta.json', { ...META, heroHeadline: 'edited English' });
    put('trackers/good/data-fr/meta.json', META_ES);
    put('trackers/good/translation-hashes.json', { locale: 'es', hashes: {} });
    put('trackers/good/data-es/meta.json', META_ES);

    const report = processRun({ root, locale: 'es', now: NOW });

    expect(report.outOfScope).toEqual([
      'trackers/good/data-fr/meta.json',
      'trackers/good/data/meta.json',
      'trackers/good/translation-hashes.json',
    ]);
    expect(JSON.parse(read('trackers/good/data/meta.json')).heroHeadline).toBe(META.heroHeadline);
    expect(existsSync(join(root, 'trackers/good/data-fr/meta.json'))).toBe(false);
    // The model's hash edit was discarded; the workflow wrote its own.
    expect(readHashes(join(root, 'trackers/good')).locales.fr).toBeDefined();
    expect(report.published).toEqual([{ slug: 'good', files: ['meta.json'] }]);
  });

  it('rejects invalid JSON, files without a spec, and schema failures', () => {
    put('trackers/good/data-es/meta.json', '{ not json');
    put('trackers/bad/data-es/update-log.json', {});
    put('trackers/old/data-es/kpis.json', [{ ...KPIS_ES[0], color: 'purple' }]);
    const r1 = processRun({ root, locale: 'es', now: NOW });
    expect(r1.rejected.map((r) => [r.slug, r.problems[0]])).toEqual([
      ['bad', 'update-log.json: no translation spec (src/lib/translation-fields.ts)'],
      ['good', expect.stringContaining('meta.json: invalid JSON')],
      ['old', expect.stringContaining('kpis.json [0].color: must be copied')],
    ]);
    expect(r1.rejected[2].problems.some((p) => p.includes('kpis.json schema [0.color]'))).toBe(true);
    expect(r1.published).toEqual([]);
    expect(git('status', '--porcelain', '--untracked-files=all')).toBe('');
  });

  it('fixing an old file is judged against the current English, so the tracker can be repaired', () => {
    put('trackers/old/data-es/meta.json', META_ES);
    const report = processRun({ root, locale: 'es', now: NOW });
    expect(report.published).toEqual([{ slug: 'old', files: ['meta.json'] }]);
  });

  it('reports nothing when the translator changed nothing', () => {
    const report = processRun({ root, locale: 'es', now: NOW });
    expect(report).toEqual({ locale: 'es', published: [], rejected: [], outOfScope: [], stage: [] });
    expect(gateVerdict(report, 6, false).ok).toBe(false);
  });
});
