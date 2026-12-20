import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { stripFiles, stripText } from './lib/strip-happening';
import { writeHashes } from '../lib/translation-run';

const partition = `[
  {
    "id": "a",
    "title": "T",
    "sources": [{ "name": "AP", "url": "https://apnews.com/x", "tier": 2 }],
    "happening": "hp_20260101_abcdef"
  },
  { "id": "b", "title": "U", "sources": [], "happening": "hp_20260101_123456" }
]
`;
const clean = `[
  {
    "id": "a",
    "title": "T",
    "sources": [{ "name": "AP", "url": "https://apnews.com/x", "tier": 2 }]
  },
  { "id": "b", "title": "U", "sources": [] }
]
`;

describe('stripText: happening ids leave the event files (2026-12-20)', () => {
  it('removes the field token by token and changes nothing else', () => {
    expect(stripText(partition, true)).toBe(clean);
    expect(stripText(clean, true)).toBeNull();
  });
  it('removes it only from the events named', () => {
    expect(JSON.parse(stripText(partition, true, new Set(['b']))!).map((e: { happening?: string }) => e.happening)).toEqual(['hp_20260101_abcdef', undefined]);
  });
  it('reaches events inside timeline eras', () => {
    const timeline = `[{"era":"E","events":[{"id":"x","title":"X","sources":[], "happening": "hp_19450101_aaaaaa"}]}]\n`;
    expect(stripText(timeline, false)).toBe(`[{"era":"E","events":[{"id":"x","title":"X","sources":[]}]}]\n`);
  });
});

describe('stripFiles: translated copies follow their English file', () => {
  it('strips every translated copy and leaves translation-hashes.json alone (v3 hashes cover only translatable strings)', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'strip-hp-'));
    const put = (rel: string, text: string) => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), text); };
    put('trackers/t/data/events/2026-01-01.json', partition);
    const es = partition.replace('"title": "T"', '"title": "T-es"');
    put('trackers/t/data-es/events/2026-01-01.json', es);
    const hashes = { version: 3 as const, locales: { es: { lastTranslated: '2026-01-02T00:00:00Z', hashes: { 'events/2026-01-01.json': 'projection-hash' } } } };
    writeHashes(path.join(root, 'trackers/t'), hashes);
    const before = fs.readFileSync(path.join(root, 'trackers/t/translation-hashes.json'), 'utf8');
    const r = stripFiles(root, ['trackers/t/data/events/2026-01-01.json']);
    expect(r.english).toEqual(['trackers/t/data/events/2026-01-01.json']);
    expect(r.locale).toEqual(['trackers/t/data-es/events/2026-01-01.json']);
    expect(r.hashes).toEqual([]);
    expect(fs.readFileSync(path.join(root, 'trackers/t/translation-hashes.json'), 'utf8')).toBe(before);
    expect(fs.readFileSync(path.join(root, 'trackers/t/data-es/events/2026-01-01.json'), 'utf8')).toBe(clean.replace('"title": "T"', '"title": "T-es"'));
  });
});
