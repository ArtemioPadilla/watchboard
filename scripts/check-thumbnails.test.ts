import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { scanTrackers } from './check-thumbnails';

describe('check-thumbnails', () => {
  it('counts page-as-thumbnail in partitions and timelines without touching files', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'thumbs-'));
    const data = path.join(dir, 't1', 'data');
    fs.mkdirSync(path.join(data, 'events'), { recursive: true });
    const page = 'https://news.example.com/2026/12/01/story';
    const partition = JSON.stringify([
      { id: 'a', sources: [{ url: page }], media: [{ type: 'article', url: page, thumbnail: page }] },
      { id: 'b', media: [{ type: 'image', url: 'https://x.com/s', thumbnail: 'https://www.aljazeera.com/wp-content/uploads/a.jpg?resize=1920%2C1440' }] },
      { id: 'c', sources: [{ url: 'https://y.com/p' }], media: [{ type: 'image', url: 'https://y.com/other', thumbnail: 'https://y.com/p' }] },
    ]);
    fs.writeFileSync(path.join(data, 'events', '2026-12-01.json'), partition);
    fs.writeFileSync(path.join(data, 'timeline.json'), JSON.stringify([
      { era: null, events: [{ id: 'd', media: [{ type: 'article', url: 'https://w.org/x', thumbnail: 'https://en.wikipedia.org/wiki/X' }] }] },
    ]));
    const r = scanTrackers(dir);
    expect(r.scanned).toBe(4);
    expect(r.bad).toBe(3);
    expect(r.byProblem).toEqual({ 'same-as-page': 2, 'page-host': 1 });
    expect(r.resizable).toBe(1);
    expect(r.findings.map((f) => f.eventId)).toEqual(['a', 'c', 'd']);
    expect(fs.readFileSync(path.join(data, 'events', '2026-12-01.json'), 'utf8')).toBe(partition);
  });
});
