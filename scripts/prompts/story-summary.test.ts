import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildStorySummaryPrompt, storySummaryInstructions } from './story-summary';

describe('story summary prompt', () => {
  it('names the file, the bullet shape and the correction rule', () => {
    const t = storySummaryInstructions('peru');
    expect(t).toContain('trackers/peru/data/coverage/summary.json');
    expect(t).toContain('"supersedes"');
    expect(t).toMatch(/Never edit or delete a bullet that has an "id"/);
  });
  it('lists the current bullets of recent events with their ids, not superseded ones', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-'));
    fs.mkdirSync(path.join(root, 'trackers/peru/data/events'), { recursive: true });
    fs.mkdirSync(path.join(root, 'trackers/peru/data/coverage'), { recursive: true });
    fs.writeFileSync(path.join(root, 'trackers/peru/data/events/2026-12-10.json'), JSON.stringify([{ id: 'quake' }]));
    const b = (id: string, text: string, extra = {}) => ({ id, text, sources: ['https://x.example/a'], addedAt: '2026-12-10T10:00:00Z', pipeline: 'nightly', ...extra });
    fs.writeFileSync(path.join(root, 'trackers/peru/data/coverage/summary.json'), JSON.stringify({ version: 1, events: { quake: { bullets: [b('b-1', 'Old toll of five people reported.', { supersededBy: 'b-2' }), b('b-2', 'Toll raised to seven people overall.')] }, older: { bullets: [b('b-9', 'An older event bullet text here.')] } } }));
    const out = buildStorySummaryPrompt('peru', root, new Date('2026-12-12T00:00:00Z'));
    expect(out).toContain('b-2: Toll raised to seven people overall.');
    expect(out).not.toContain('b-1:');
    expect(out).not.toContain('b-9');
  });
  });
  it('lists recent events covered by enough outlets, with headline and URL to cite', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-'));
    fs.mkdirSync(path.join(root, 'trackers/peru/data/events'), { recursive: true });
    fs.mkdirSync(path.join(root, 'ontology/coverage'), { recursive: true });
    fs.writeFileSync(path.join(root, 'trackers/peru/data/events/2026-12-10.json'), JSON.stringify([{ id: 'quake' }, { id: 'thin' }]));
    const item = (name: string, n: number) => ({ outlet: name.toLowerCase(), name, url: `https://${name.toLowerCase()}.example/${n}`, headline: `${name} headline ${n}`, firstSeen: null, publishedAt: null, tier: 2, lang: 'en', country: null, match: 'headline' });
    fs.writeFileSync(path.join(root, 'ontology/coverage/2026-12.json'), JSON.stringify({ version: 1, month: '2026-12', updatedAt: null, stories: {
      'peru/quake': { tracker: 'peru', eventId: 'quake', date: '2026-12-10', updatedAt: null, items: [item('AP', 1), item('BBC', 2), item('Reuters', 3)] },
      'peru/thin': { tracker: 'peru', eventId: 'thin', date: '2026-12-10', updatedAt: null, items: [item('AP', 4)] },
    } }));
    const out = buildStorySummaryPrompt('peru', root, new Date('2026-12-12T00:00:00Z'));
    expect(out).toContain('Coverage to summarise');
    expect(out).toContain('- quake (3 outlets)');
    expect(out).toContain('BBC (tier 2): BBC headline 2 — https://bbc.example/2');
    expect(out).not.toContain('- thin');
  });
});
