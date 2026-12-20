import { describe, it, expect } from 'vitest';
import {
  resyncedLocaleText,
  buildStringTable,
  checkResponse,
  chunkInputText,
  collectStrings,
  emptyMemory,
  isIdentityString,
  lookup,
  materialise,
  pairStrings,
  parseMemory,
  partRejectReason,
  rejectReason,
  remember,
  serializeMemory,
  SEGMENT_MAX,
  sha256,
  splitLong,
  TIERS,
  type Memory,
  type PendingFile,
  type TableItem,
} from './string-table';
import { FIELD_SPECS, compareDigests, compareToSource } from '../lib/translation-run';

const NOW = Date.parse('2026-12-14T12:00:00Z');
const P = (file: string) => FIELD_SPECS[file.startsWith('events/') ? 'events/*.json' : file].map((f) => f.path);
const file = (slug: string, rel: string, data: unknown): PendingFile => ({ slug, rel, patterns: P(rel), data });
const mem = (pairs: Record<string, string>, locale = 'es'): Memory => {
  const m = emptyMemory(locale);
  for (const [en, tr] of Object.entries(pairs)) m.entries[sha256(en)] = { t: tr, d: '2026-12-01' };
  return m;
};
const texts = (items: TableItem[]) => items.map((i) => i.text);
const table = (files: PendingFile[], rank: string[], memory = emptyMemory('es'), maxChars = 1e6, maxChunks = 10) =>
  buildStringTable({ files, trackerRank: new Map(rank.map((s, i) => [s, i])), memory, now: NOW, maxChars, maxChunks });

describe('collectStrings', () => {
  it('finds the translatable fields only, in document order, and skips empty strings', () => {
    const kpis = [
      { id: 'k1', label: 'Deaths', value: '1,200', contestNote: '', source: 'UN' },
      { id: 'k2', label: 'Displaced', value: '3M', deltaNote: 'Up from last week' },
    ];
    expect(collectStrings(kpis, P('kpis.json')).map((s) => [s.pattern, s.value])).toEqual([
      ['[].label', 'Deaths'],
      ['[].label', 'Displaced'],
      ['[].deltaNote', 'Up from last week'],
    ]);
  });

  it('walks nested patterns (timeline eras → events)', () => {
    const tl = [{ era: 'Early war', events: [{ id: 'a', title: 'Siege begins', detail: 'Troops arrive.', year: 'Mar 1, 2022' }] }];
    expect(collectStrings(tl, P('timeline.json')).map((s) => s.value)).toEqual(['Early war', 'Siege begins', 'Troops arrive.']);
  });
});

describe('isIdentityString', () => {
  it('passes strings with no letters and bare URLs straight through', () => {
    expect(isIdentityString('1,200')).toBe(true);
    expect(isIdentityString('—')).toBe(true);
    expect(isIdentityString('https://example.org/a')).toBe(true);
    expect(isIdentityString('1,200 dead')).toBe(false);
  });
});

describe('buildStringTable: order', () => {
  const tracker = (slug: string, newest: string, month: string, old: string) => [
    file(slug, `events/${old}.json`, [{ id: `${slug}-o`, title: `${slug} old event`, detail: `${slug} old detail` }]),
    file(slug, 'timeline.json', [{ era: `${slug} era`, events: [] }]),
    file(slug, 'kpis.json', [{ id: 'k', label: `${slug} label`, value: '1' }]),
    file(slug, `events/${month}.json`, [{ id: `${slug}-m`, title: `${slug} month event` }]),
    file(slug, `events/${newest}.json`, [{ id: `${slug}-n`, title: `${slug} new event`, detail: `${slug} new detail` }]),
    file(slug, 'digests.json', [{ date: newest, title: `${slug} digest`, summary: `${slug} summary` }]),
    file(slug, 'meta.json', { heroHeadline: `${slug} headline`, lastUpdated: '2026-12-14T00:00:00Z' }),
  ];

  it('is tier-major across trackers: front, events of 7 days, digests of 14, then the backlog', () => {
    const t = table([...tracker('quiet', '2026-12-10', '2026-11-25', '2024-01-01'), ...tracker('busy', '2026-12-13', '2026-11-30', '2025-01-01')], ['busy', 'quiet']);
    expect(texts(t.chunks.flat())).toEqual([
      'busy headline',
      'quiet headline',
      'busy label',
      'quiet label',
      'busy new event',
      'busy new detail',
      'quiet new event',
      'quiet new detail',
      'busy digest',
      'busy summary',
      'quiet digest',
      'quiet summary',
      // Backlog: partitions of the last 30 days first, then timeline, then older partitions.
      'busy month event',
      'quiet month event',
      'busy era',
      'quiet era',
      'busy old event',
      'busy old detail',
      'quiet old event',
      'quiet old detail',
    ]);
    expect(t.chunks.flat().slice(0, 4).every((i) => i.tier === TIERS.front)).toBe(true);
    expect(t.chunks.flat()[0].src).toBe('busy/meta.json');
  });

  it('puts every missing meta first, then stale metas, then missing kpis, then stale kpis', () => {
    const t = table(
      [
        { ...file('a', 'kpis.json', [{ id: 'k', label: 'A label' }]), missing: false },
        { ...file('a', 'meta.json', { heroHeadline: 'A headline' }), missing: false },
        { ...file('z', 'kpis.json', [{ id: 'k', label: 'Z label' }]), missing: true },
        { ...file('z', 'meta.json', { heroHeadline: 'Z headline' }), missing: true },
      ],
      ['a', 'z'],
    );
    expect(texts(t.chunks.flat())).toEqual(['Z headline', 'A headline', 'Z label', 'A label']);
  });

  it('puts newer partitions first within a tracker', () => {
    const t = table(
      [
        file('a', 'events/2026-12-01.json', [{ id: '1', title: 'First of December' }]),
        file('a', 'events/2026-12-12.json', [{ id: '2', title: 'Twelfth of December' }]),
        file('a', 'events/2026-12-05.json', [{ id: '3', title: 'Fifth of December' }]),
      ],
      ['a'],
    );
    expect(texts(t.chunks.flat())).toEqual(['Twelfth of December', 'Fifth of December', 'First of December']);
  });

  it('translates digests of the last 14 days early and leaves older entries for the backlog', () => {
    // NOW is 2026-12-14 12:00: entries 0..13 are within 14 days, 14..16 are not.
    const digests = Array.from({ length: 17 }, (_, i) => ({ date: new Date(NOW - i * 86_400_000).toISOString().slice(0, 10), title: `Digest ${i}`, summary: `Summary ${i}` }));
    const t = table([file('a', 'digests.json', digests), file('a', 'timeline.json', [{ era: 'An era', events: [] }])], ['a']);
    const order = texts(t.chunks.flat());
    expect(order.indexOf('Digest 13')).toBeLessThan(order.indexOf('An era'));
    expect(order.indexOf('Digest 14')).toBeGreaterThan(order.indexOf('An era'));
    expect(t.stats.byTier[TIERS.recentDigests].distinct).toBe(28);
    expect(t.stats.byTier[TIERS.backlog].distinct).toBe(7);
    expect(t.stats.queuedByTier[TIERS.recentDigests].distinct).toBe(28);
  });
});

describe('buildStringTable: dedupe, memory and chunks', () => {
  it('sends each distinct string once, at its highest-priority place', () => {
    const t = table(
      [
        file('b', 'claims.json', [{ question: 'Who fired first?' }]),
        file('a', 'kpis.json', [{ id: 'k', label: 'Who fired first?' }, { id: 'k2', label: 'Deaths' }]),
        file('b', 'kpis.json', [{ id: 'k', label: 'Deaths' }]),
      ],
      ['a', 'b'],
    );
    const items = t.chunks.flat();
    expect(texts(items)).toEqual(['Who fired first?', 'Deaths']);
    expect(items[0].f).toBe('kpis.json [].label');
    expect(t.stats.strings).toBe(4);
    expect(t.stats.distinct).toBe(2);
  });

  it('skips what the memory holds and what needs no translation', () => {
    const t = table([file('a', 'kpis.json', [{ id: 'k', label: 'Deaths' }, { id: 'k2', label: 'Injured' }, { id: 'k3', label: '2025–2026' }])], ['a'], mem({ Deaths: 'Muertes' }));
    expect(texts(t.chunks.flat())).toEqual(['Injured']);
    expect(t.stats.memoryHits).toBe(2);
  });

  it('cuts chunks at maxChars, keeps an oversize string alone, stops at maxChunks', () => {
    const long = 'x'.repeat(50) + ' long';
    const t = table([file('a', 'kpis.json', ['aaaa one', 'bbbb two', long, 'cccc three', 'dddd four'].map((label, i) => ({ id: `k${i}`, label })))], ['a'], emptyMemory('es'), 20, 3);
    expect(t.chunks.map(texts)).toEqual([['aaaa one', 'bbbb two'], [long], ['cccc three', 'dddd four']]);
    expect(t.chunks.flat().map((i) => i.id)).toEqual(['s1', 's2', 's3', 's4', 's5']);
    const capped = table([file('a', 'kpis.json', ['aaaa one', 'bbbb two', long, 'cccc three'].map((label, i) => ({ id: `k${i}`, label })))], ['a'], emptyMemory('es'), 20, 2);
    expect(capped.chunks).toHaveLength(2);
    expect(capped.stats.queued).toBe(3);
    expect(capped.stats.distinct).toBe(4);
  });

  it('writes the model input as one compact array of {id, f, text}', () => {
    const t = table([file('a', 'meta.json', { heroHeadline: 'Talks "resume"' })], ['a']);
    const parsed = JSON.parse(chunkInputText(t.chunks[0]));
    expect(parsed).toEqual([{ id: 's1', f: 'meta.json heroHeadline', text: 'Talks "resume"' }]);
  });
});

describe('memory', () => {
  it('round-trips through its one-line-per-entry serialisation, sorted', () => {
    const m = mem({ Zebra: 'Cebra', Apple: 'Manzana "roja"' });
    const text = serializeMemory(m);
    expect(parseMemory(text, 'es')).toEqual(m);
    expect(JSON.parse(text)).toEqual(m);
    const keys = Object.keys(JSON.parse(text).entries);
    expect(keys).toEqual([...keys].sort());
    expect(text.split('\n').filter((l) => l.includes('"t":'))).toHaveLength(2);
  });

  it('refuses a memory of another locale', () => {
    expect(() => parseMemory(serializeMemory(emptyMemory('fr')), 'es')).toThrow();
  });

  it('looks strings up by sha256 of the English', () => {
    const m = mem({ Deaths: 'Muertes' });
    expect(lookup(m, 'Deaths')).toBe('Muertes');
    expect(lookup(m, 'deaths')).toBeUndefined();
    expect(lookup(m, '1,200')).toBe('1,200');
  });
});

describe('rejectReason / checkResponse', () => {
  it('rejects empty, non-string, English left in and broken tags, URLs or placeholders', () => {
    expect(rejectReason('Talks resume', '', 'es')).toBe('empty');
    expect(rejectReason('Talks resume', 3, 'es')).toBe('not a string');
    expect(rejectReason('Ceasefire talks resume in Doha', 'Ceasefire talks resume in Doha', 'es')).toBe('identical to the English');
    expect(rejectReason('The army said that it had withdrawn from the city', 'The army said that it had withdrawn from the city.', 'es')).toBe('reads as English');
    expect(rejectReason('Line one<br>line two', 'Línea uno línea dos', 'es')).toBe('HTML tags changed');
    expect(rejectReason('See https://a.org/x for details', 'Ver detalles', 'es')).toBe('URLs changed');
    expect(rejectReason('Day {n} of the siege', 'Día del asedio', 'es')).toBe('placeholders changed');
    expect(rejectReason('Talks', 'Las conversaciones se reanudan en Doha tras meses de estancamiento y presión', 'es')).toBe('much longer than the English');
  });

  it('accepts a real translation, a short label kept as is and a list of names', () => {
    expect(rejectReason('Ceasefire talks resume in Doha', 'Se reanudan en Doha las conversaciones de cese al fuego', 'es')).toBeNull();
    expect(rejectReason('Inflation (IPCA)', 'Inflation (IPCA)', 'pt')).toBeNull();
    expect(rejectReason('UNAMA, OCHA, WHO', 'UNAMA, OCHA, WHO', 'es')).toBeNull();
    // operationName is exempt from the English checks, as in check-translations.ts.
    expect(rejectReason('Operation Epic Fury Begins', 'Operation Epic Fury Begins', 'es', false)).toBeNull();
  });

  it('sorts a reply into accepted, rejected, missing and unknown', () => {
    const chunk: TableItem[] = [
      { id: 's1', hash: sha256('Deaths'), f: 'kpis.json [].label', text: 'Deaths', tier: 1 },
      { id: 's2', hash: sha256('Talks resume in Doha'), f: 'meta.json heroHeadline', text: 'Talks resume in Doha', tier: 0 },
      { id: 's3', hash: sha256('1,200 killed'), f: 'kpis.json [].label', text: '1,200 killed', tier: 1 },
      { id: 's4', hash: sha256('Gone'), f: 'kpis.json [].label', text: 'Gone', tier: 1 },
    ];
    const r = checkResponse(chunk, { s1: 'Muertes', s2: 'Talks resume in Doha', s3: '1.200 muertos', s99: 'x' }, 'es');
    expect(r.accepted.map((a) => a.item.id)).toEqual(['s1', 's3']);
    expect(r.rejected.map((x) => [x.id, x.reason])).toEqual([['s2', 'identical to the English']]);
    expect(r.missing).toEqual(['s4']);
    expect(r.unknown).toEqual(['s99']);
    expect(r.digitWarnings).toEqual([]);
    expect(checkResponse(chunk, { s3: '1.300 muertos' }, 'es').digitWarnings).toEqual(['s3']);
    // Not an object: everything stays pending.
    expect(checkResponse(chunk, ['Muertes'], 'es').missing).toHaveLength(4);
  });

  it('accepts a part of a split string that comes back unchanged because it is only names (#footerNote)', () => {
    const names = 'Informador, López-Dóriga Digital, Nación321, Serpientes y Escaleras, Reforma, PorEsto, UnoTV, Revista Punto de Vista';
    // The check the whole string gets refuses it on its own …
    expect(rejectReason(names, names, 'es')).toBe('identical to the English');
    // … a part may come back unchanged, unless it reads as English.
    expect(partRejectReason(names, names, 'es')).toBeNull();
    const prose = 'The army said that it had withdrawn from the city after the talks';
    expect(partRejectReason(prose, prose, 'es')).toBe('reads as English');

    const head = 'Data sourced from the official gazette of the federation and the national statistics institute, and from these outlets: ';
    const footer = head.repeat(10) + names.repeat(12);
    const t = table([file('a', 'meta.json', { footerNote: footer })], ['a']);
    const item = t.chunks[0][0];
    expect(item.parts!.length).toBeGreaterThan(1);
    const reply: Record<string, string> = {};
    for (const p of item.parts!) reply[p.id] = p.text.startsWith('Data sourced') ? p.text.replaceAll('Data sourced from the official gazette of the federation and the national statistics institute, and from these outlets:', 'Datos del diario oficial de la federación y del instituto nacional de estadística, y de estos medios:') : p.text;
    const r = checkResponse([item], reply, 'es');
    expect(r.rejected).toEqual([]);
    expect(r.accepted).toHaveLength(1);
    // Every part copied: the whole is identical to the English and refused.
    const copied = Object.fromEntries(item.parts!.map((p) => [p.id, p.text]));
    expect(checkResponse([item], copied, 'es').accepted).toEqual([]);
  });

  it('remember() counts only new or changed entries', () => {
    const m = emptyMemory('es');
    const item: TableItem = { id: 's1', hash: sha256('Deaths'), f: '', text: 'Deaths', tier: 1 };
    expect(remember(m, [{ item, translation: 'Muertes' }], '2026-12-14')).toBe(1);
    expect(remember(m, [{ item, translation: 'Muertes' }], '2026-12-15')).toBe(0);
    expect(m.entries[sha256('Deaths')]).toEqual({ t: 'Muertes', d: '2026-12-14' });
  });
});

describe('materialise', () => {
  // A compact file, as several hundred tracker files are: re-serialising
  // would rewrite every line. The write-back must keep every non-translated
  // byte.
  const kpisText =
    '[\n  {"id": "k1", "label": "Deaths", "value": "1,200", "source": "UN \\u2014 OCHA", "tier": 1, "lastUpdated": "2026-12-14"},\n' +
    '  {"id": "k2", "label": "Displaced", "value": "3.1M",   "deltaNote": "Up 4%", "contested": false}\n]\n';
  const kpisMem = mem({ Deaths: 'Muertes', Displaced: 'Desplazados', 'Up 4%': 'Sube 4 %' });

  it('replaces only the translatable string tokens, byte for byte elsewhere', () => {
    const out = materialise('kpis.json', kpisText, P('kpis.json'), kpisMem)!;
    expect(out).not.toBeNull();
    expect(out.text).toBe(kpisText.replace('"Deaths"', '"Muertes"').replace('"Displaced"', '"Desplazados"').replace('"Up 4%"', '"Sube 4 %"'));
    // And it passes the structural validation the workflow runs.
    expect(compareToSource(JSON.parse(kpisText), JSON.parse(out.text), P('kpis.json'))).toEqual([]);
  });

  it('keeps lastUpdated and every other meta field identical', () => {
    const metaText = JSON.stringify({ heroHeadline: 'Talks resume', dateline: 'DAY 12 — DECEMBER 2026', lastUpdated: '2026-12-14T03:00:00.000Z', dayCount: 12, breaking: true, operationName: 'Operation X' }, null, 2) + '\n';
    const m = mem({ 'Talks resume': 'Se reanudan las conversaciones', 'DAY 12 — DECEMBER 2026': 'DÍA 12 — DICIEMBRE DE 2026', 'Operation X': 'Operation X' });
    const out = JSON.parse(materialise('meta.json', metaText, P('meta.json'), m)!.text);
    const en = JSON.parse(metaText);
    expect(out.lastUpdated).toBe(en.lastUpdated);
    expect(out.dayCount).toBe(12);
    expect(out.breaking).toBe(true);
    expect(out.heroHeadline).toBe('Se reanudan las conversaciones');
  });

  it('writes nothing while any string is missing', () => {
    expect(materialise('kpis.json', kpisText, P('kpis.json'), mem({ Deaths: 'Muertes' }))).toBeNull();
    expect(materialise('meta.json', '{"heroHeadline": "A", "heroSubtitle": "Talks"}', P('meta.json'), mem({ A: 'B' }))).toBeNull();
  });

  it('writes digests as the longest fully translated newest-first prefix', () => {
    const digests = [
      { date: '2026-12-14', title: 'New one', summary: 'Fresh news', sectionsUpdated: ['kpis'] },
      { date: '2026-12-13', title: 'Older', summary: 'Old news', sectionsUpdated: [] },
      { date: '2026-12-12', title: 'Oldest', summary: 'Ancient news', sectionsUpdated: [] },
    ];
    const text = JSON.stringify(digests, null, 2) + '\n';
    const m = mem({ 'New one': 'Nueva', 'Fresh news': 'Noticias frescas', Older: 'Anterior', 'Ancient news': 'Noticias viejas' });
    const out = materialise('digests.json', text, P('digests.json'), m)!;
    expect(out.entries).toBe(1);
    const parsed = JSON.parse(out.text);
    expect(parsed).toEqual([{ ...digests[0], title: 'Nueva', summary: 'Noticias frescas' }]);
    expect(compareDigests(digests, parsed, P('digests.json'))).toEqual([]);
    // Nothing for the newest entry → nothing at all.
    expect(materialise('digests.json', text, P('digests.json'), mem({ Older: 'Anterior', 'Old news': 'x' }))).toBeNull();
  });
});

describe('pairStrings', () => {
  it('pairs a validated translation with its English field by field', () => {
    const en = [{ id: 'k', label: 'Deaths', value: '1' }, { id: 'j', label: 'Injured', value: '2' }];
    const tr = [{ id: 'k', label: 'Muertes', value: '1' }, { id: 'j', label: 'Heridos', value: '2' }];
    expect(pairStrings(en, tr, P('kpis.json')).map((p) => [p.en, p.tr])).toEqual([
      ['Deaths', 'Muertes'],
      ['Injured', 'Heridos'],
    ]);
  });
});

describe('long strings', () => {
  const sentence = (i: number) => `Sentence number ${i} describes what happened on that day in some detail, with "quotes" too.`;
  const long = Array.from({ length: 60 }, (_, i) => sentence(i)).join(' ');

  it('splits at sentence ends into parts that rejoin to the English', () => {
    const parts = splitLong(long);
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.map((p) => p.text + p.sep).join('')).toBe(long);
    for (const p of parts) expect(JSON.stringify(p.text).length - 2).toBeLessThanOrEqual(SEGMENT_MAX);
    for (const p of parts.slice(0, -1)) expect(p.text.endsWith('.')).toBe(true);
    expect(splitLong('short')).toEqual([{ text: 'short', sep: '' }]);
    // No sentence end and no space: a hard cut, still lossless.
    const blob = 'x'.repeat(4000);
    expect(splitLong(blob).map((p) => p.text + p.sep).join('')).toBe(blob);
  });

  it('sends a long string as parts, every line of the chunk file under the Read tool cut', () => {
    const t = table([file('a', 'events/2026-12-13.json', [{ id: 'e', title: 'Short title', detail: long }])], ['a']);
    const item = t.chunks.flat().find((i) => i.text === long)!;
    expect(item.parts!.map((p) => p.id)).toEqual(item.parts!.map((_, k) => `${item.id}.${k + 1}`));
    for (const line of chunkInputText(t.chunks[0]).split('\n')) expect(line.length).toBeLessThan(2000);
  });

  it('accepts a split string only with every part, joined with the English separators', () => {
    const t = table([file('a', 'events/2026-12-13.json', [{ id: 'e', detail: long }])], ['a']);
    const item = t.chunks[0][0];
    const reply: Record<string, string> = {};
    item.parts!.forEach((p, k) => (reply[p.id] = `Parte ${k} traducida con su contenido completo y fiel al original de este día.`));
    const ok = checkResponse([item], reply, 'es');
    expect(ok.accepted).toHaveLength(1);
    expect(ok.accepted[0].translation).toBe(item.parts!.map((p, k) => `Parte ${k} traducida con su contenido completo y fiel al original de este día.` + p.sep).join(''));
    const { [item.parts![1].id]: _dropped, ...partial } = reply;
    const missing = checkResponse([item], partial, 'es');
    expect(missing.accepted).toEqual([]);
    expect(missing.missing).toEqual([item.parts![1].id]);
  });
});

describe('resyncedLocaleText', () => {
  const en = JSON.stringify([
    { id: 'k1', label: 'Deaths', value: '1,350', lastUpdated: '2026-12-20' },
    { id: 'k2', label: 'Displaced', value: '3M', contestNote: 'UN figure' },
  ], null, 2) + '\n';
  const es = [
    { id: 'k1', label: 'Muertes', value: '1,200', lastUpdated: '2026-12-01' },
    { id: 'k2', label: 'Desplazados', value: '3M', contestNote: 'Cifra de la ONU' },
  ];

  it('is the English bytes with the translation\'s strings at the same paths', () => {
    const text = resyncedLocaleText('kpis.json', en, es)!;
    expect(text).toBe(en.replace('"Deaths"', '"Muertes"').replace('"Displaced"', '"Desplazados"').replace('"UN figure"', '"Cifra de la ONU"'));
    expect(compareToSource(JSON.parse(en), JSON.parse(text), FIELD_SPECS['kpis.json'].map((f) => f.path))).toEqual([]);
  });

  it('is null when the translation does not cover the English text', () => {
    const more = JSON.stringify([...JSON.parse(en), { id: 'k3', label: 'Missing', value: '1' }]);
    expect(resyncedLocaleText('kpis.json', more, es)).toBeNull();
    expect(resyncedLocaleText('nothing.json', en, es)).toBeNull();
  });

  it('keeps a digests prefix at the length the translation has', () => {
    const enD = JSON.stringify([
      { date: '2026-12-14', title: 'B', summary: 'b', provenance: { method: 'llm', generatedAt: '2026-12-14T15:00:00Z' } },
      { date: '2026-12-13', title: 'A', summary: 'a' },
    ], null, 2);
    const esD = [{ date: '2026-12-14', title: 'B (es)', summary: 'b (es)', provenance: { method: 'llm' } }];
    const text = resyncedLocaleText('digests.json', enD, esD)!;
    expect(JSON.parse(text)).toEqual([{ date: '2026-12-14', title: 'B (es)', summary: 'b (es)', provenance: { method: 'llm', generatedAt: '2026-12-14T15:00:00Z' } }]);
  });
});
