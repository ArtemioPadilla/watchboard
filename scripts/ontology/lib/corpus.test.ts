import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { loadCorpus } from './corpus';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'corpus-'));
const write = (rel: string, v: unknown) => {
  fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  fs.writeFileSync(path.join(root, rel), JSON.stringify(v));
};
write('trackers/a/tracker.json', { slug: 'a', status: 'active', country: 'IR' });
write('trackers/a/data/events/2026-05-02.json', [{ id: 'e1', year: 'May 2, 2026', title: 'T1', type: 'diplomatic', detail: 'D1', sources: [{ name: 'NPR', url: 'https://npr.org/x', tier: 2 }] }]);
write('trackers/a/data/timeline.json', [{ era: 'Era', events: [{ id: 'e2', year: 'Mar 1, 2020', title: 'T2', type: 'x', detail: 'D2', sources: [] }, { id: 'e3', year: '1910', title: 'T3', type: 'x', detail: '', sources: [] }] }]);
write('trackers/d/tracker.json', { slug: 'd', status: 'draft' });
write('trackers/d/data/events/2026-05-02.json', [{ id: 'x', year: 'May 2, 2026', title: 'X', type: 'x', detail: '', sources: [] }]);
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

describe('loadCorpus (working tree)', () => {
  const c = loadCorpus({ root, keepTexts: true });
  it('reads partitions and timeline eras, skipping drafts', () => {
    expect([...c.trackers.keys()]).toEqual(['a']);
    expect(c.events.map((e) => e.id).sort()).toEqual(['e1', 'e2', 'e3']);
  });
  it('dates partition events by file and timeline events by their year field', () => {
    const byId = new Map(c.events.map((e) => [e.id, e]));
    expect(['e1', 'e2', 'e3'].map((id) => byId.get(id)!.date)).toEqual(['2026-05-02', '2020-03-01', null]);
    expect(byId.get('e1')).toMatchObject({ tracker: 'a', origin: 'partition', file: 'trackers/a/data/events/2026-05-02.json' });
  });
  it('keeps raw texts on request', () => {
    expect(c.texts.get('trackers/a/data/events/2026-05-02.json')).toContain('"e1"');
  });
});
