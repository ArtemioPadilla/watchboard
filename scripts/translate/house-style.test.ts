import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { currentTranslationHash } from '../lib/translation-run';
import { applyHouseStyle } from './house-style';
import { emptyMemory, serializeMemory, sha256 } from './string-table';

let root = '';
afterEach(() => rmSync(root, { recursive: true, force: true }));
const put = (rel: string, v: unknown): void => { mkdirSync(dirname(join(root, rel)), { recursive: true }); writeFileSync(join(root, rel), typeof v === 'string' ? v : JSON.stringify(v, null, 2)); };
const read = (rel: string): string => readFileSync(join(root, rel), 'utf8');

it('fixes the memory and what is served, and leaves a file behind its English for the write-back', () => {
  root = mkdtempSync(join(tmpdir(), 'house-style-'));
  const kpi = (label: string) => [{ id: 'a', label, value: '3', source: 'x', lastUpdated: '2026-12-01' }];
  const memory = emptyMemory('es');
  memory.entries[sha256('RSF siege')] = { t: 'Asedio de las FAR', d: '2026-12-01' };
  put('i18n/memory/es.json', serializeMemory(memory));
  for (const slug of ['now', 'behind']) {
    put(`trackers/${slug}/tracker.json`, { slug });
    put(`trackers/${slug}/data/kpis.json`, kpi('RSF siege'));
    put(`trackers/${slug}/data-es/kpis.json`, kpi('Asedio de las FAR'));
  }
  const hash = currentTranslationHash(join(root, 'trackers/now'), 'es', 'kpis.json');
  put('trackers/now/translation-hashes.json', { version: 3, locales: { es: { hashes: { 'kpis.json': hash } } } });
  put('trackers/behind/translation-hashes.json', { version: 3, locales: { es: { hashes: { 'kpis.json': 'another' } } } });

  expect(applyHouseStyle(root, { write: false }).files).toEqual(['i18n/memory/es.json', 'trackers/now/data-es/kpis.json']);
  expect(read('i18n/memory/es.json')).toContain('FAR');
  applyHouseStyle(root, { write: true });
  expect(read('i18n/memory/es.json')).toContain('Asedio de las RSF');
  expect(read('trackers/now/data-es/kpis.json')).toContain('Asedio de las RSF');
  expect(read('trackers/behind/data-es/kpis.json')).toContain('Asedio de las FAR');
  expect(applyHouseStyle(root, { write: true }).changes).toEqual([]);
});
