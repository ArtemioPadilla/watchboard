import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { main, RESOLUTION_MAX, settleNote } from '../scripts/settle-notes';

describe('notes that say how things are', () => {
  it('loses the plan whose day passed and keeps the rest', () => {
    const row = { id: 'k', deltaNote: 'Exports rose. A further round of talks is set for Sep 28–29.', lastUpdated: '2026-09-22' };
    expect(settleNote(row, 'kpis.json', '2026-12-24')).toHaveLength(1);
    expect(row.deltaNote).toBe('Exports rose.');
    const only = { id: 'k', deltaNote: 'Talks are set for Sep 28.', lastUpdated: '2026-09-22' };
    expect(settleNote(only, 'kpis.json', '2026-12-24')).toEqual([]);
  });
  it('an answer that became a log keeps two sentences and what it settled', () => {
    const row: Record<string, unknown> = { id: 'c', resolution: `Resolved by the Supreme Court. The tariffs ended. ${'Then more happened that day. '.repeat(40)}` };
    settleNote(row, 'claims.json', '2026-12-24');
    expect(row).toMatchObject({ resolution: 'Resolved by the Supreme Court. The tariffs ended.', status: 'resolved' });
    const short = { id: 'c', resolution: 'Talks go on. Nothing is signed. Both sides blame each other.' };
    expect(short.resolution.length).toBeLessThan(RESOLUTION_MAX);
    expect(settleNote(short, 'claims.json', '2026-12-24')).toEqual([]);
  });
});

describe('a note that became a log (plan 6.4)', () => {
  const log = 'Counted by the Health Ministry. ' + 'Sep 24: five more people were killed in the city by fire from the air. '.repeat(20);
  it('goes back to what it said when its figure did not move, else keeps its opening', () => {
    const row = { id: 'k', value: '100', contestNote: log };
    settleNote(row, 'kpis.json', '2026-12-24', { id: 'k', value: '100', contestNote: 'Counted by the ministry; Israel disputes it.' });
    expect(row.contestNote).toBe('Counted by the ministry; Israel disputes it.');
    const moved = { id: 'k', value: '120', contestNote: log };
    settleNote(moved, 'kpis.json', '2026-12-24', { id: 'k', value: '100', contestNote: 'It was 100.' });
    expect(moved.contestNote).toMatch(/^Counted by the Health Ministry\. Sep 24/);
    expect(moved.contestNote.split(/\s+/).length).toBeLessThanOrEqual(60);
  });
  it('one endless sentence leaves, and what Zod wants stays as an empty text', () => {
    const endless = `It rose ${'and rose '.repeat(60)}.`;
    const kpi: Record<string, unknown> = { id: 'k', deltaNote: endless };
    settleNote(kpi, 'kpis.json', '2026-12-24');
    expect('deltaNote' in kpi).toBe(false);
    const cas = { id: 'c', note: endless };
    settleNote(cas, 'casualties.json', '2026-12-24');
    expect(cas.note).toBe('');
  });
  it('loses the marks and what it says about the run', () => {
    const row = { id: 'k', contestNote: 'Rates **rose** -- twice. The article could not be opened (HTTP 403).' };
    settleNote(row, 'kpis.json', '2026-12-24');
    expect(row.contestNote).toBe('Rates rose — twice.');
  });
  it('compares with the base, keeps the layout of the file and settles the footer', () => {
    const root = mkdtempSync(join(tmpdir(), 'notes-'));
    try {
      const dir = join(root, 'trackers/gaza/data');
      mkdirSync(dir, { recursive: true });
      const kpis = (note: string) => `[\n    { "id": "k", "value": "100", "contestNote": ${JSON.stringify(note)} }\n]\n`;
      const git = (...a: string[]) => execFileSync('git', a, { cwd: root, stdio: 'pipe' });
      writeFileSync(join(dir, 'kpis.json'), kpis('Israel disputes it.'));
      writeFileSync(join(dir, 'meta.json'), JSON.stringify({ operationName: 'x', footerNote: 'Data from the UN.' }));
      git('init', '-q'); git('add', '-A'); git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'base');
      writeFileSync(join(dir, 'kpis.json'), kpis(log));
      writeFileSync(join(dir, 'meta.json'), JSON.stringify({ operationName: 'x', footerNote: `Data from the UN. ${log}` }));
      expect(main(['--base', 'HEAD', '--files-out', join(root, 'out.txt')], root).map((c) => c.field)).toEqual(['contestNote', 'footerNote']);
      expect(readFileSync(join(dir, 'kpis.json'), 'utf8')).toBe(kpis('Israel disputes it.'));
      expect(JSON.parse(readFileSync(join(dir, 'meta.json'), 'utf8')).footerNote).toBe('Data from the UN.');
      expect(readFileSync(join(root, 'out.txt'), 'utf8').trim().split('\n')).toHaveLength(2);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
});
